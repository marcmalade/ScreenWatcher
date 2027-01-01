'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const captureOptions = require('../src/renderer/capture-options');

const renderer = require.resolve('../src/renderer/app');
const rendererCode = fs.readFileSync(renderer, 'utf8');

function track(kind) {
  return {
    kind, readyState: 'live',
    getSettings: () => ({ width: 1920, height: 1080 }),
    async applyConstraints(constraints) { this.constraints = constraints; },
    stop() { this.readyState = 'ended'; },
  };
}

function stream(...tracks) {
  return {
    getTracks: () => tracks,
    getVideoTracks: () => tracks.filter((item) => item.kind === 'video'),
    getAudioTracks: () => tracks.filter((item) => item.kind === 'audio'),
  };
}

function setupCapture({ unavailable = false, missingSystemAudio = false, devices = [] } = {}) {
  const calls = { targets: [], display: [], microphone: [], graphs: [] };
  const videoTrack = track('video');
  const systemTrack = track('audio');
  const micTrack = track('audio');
  const display = stream(...(missingSystemAudio ? [videoTrack] : [videoTrack, systemTrack]));
  const microphone = stream(micTrack);
  const element = { addEventListener() {} };
  const microphoneSelect = {
    ...element, value: 'default', options: [],
    replaceChildren() { this.options = []; },
    append(option) { this.options.push(option); },
  };
  const controls = {
    '#source': { ...element, selectedOptions: [{ dataset: unavailable ? { unavailable: 'true' } : {} }] },
    '#microphone': microphoneSelect,
    '#audioSource': { ...element, value: 'mic', options: [{ value: 'mic' }, { value: 'system_mic' }] },
  };
  const context = vm.createContext({
    document: {
      querySelector: (selector) => controls[selector] || element,
      querySelectorAll: () => [],
      createElement: () => ({}),
    },
    window: {
      captureOptions,
      createButtonGesture() {},
      addEventListener() {},
      screenWatcher: {
        getInfo: () => new Promise(() => {}),
        onStatus() {},
        onToggleRequest() {},
        async setCaptureTarget(target) { calls.targets.push(target); },
      },
    },
    navigator: { mediaDevices: {
      enumerateDevices: async () => devices,
      async getDisplayMedia(constraints) {
        calls.display.push(constraints);
        return constraints.audio ? display : stream(videoTrack);
      },
      async getUserMedia(constraints) {
        calls.microphone.push(constraints);
        return microphone;
      },
    } },
    prepareGraph: async (system, mic, gain, capturePcm) => {
      calls.graphs.push({ system, mic, gain, capturePcm });
      return { context: { close: async () => {} }, destination: { stream: stream() } };
    },
  });
  vm.runInContext(rendererCode, context, { filename: renderer });
  vm.runInContext('prepareAudioGraph = prepareGraph', context);
  return {
    calls, videoTrack, systemTrack, micTrack, microphoneSelect, audioSelect: controls['#audioSource'],
    refreshMicrophones: (id) => vm.runInContext('refreshMicrophones', context)(id),
    async acquire(kind, audioSource) {
      const settings = { kind, audioSource, sourceId: 'window:42:0', displayId: '', fps: 30, resolution: '720', micDeviceId: 'test-mic', micGain: 80 };
      return vm.runInContext('acquireCaptureStreams', context)(settings);
    },
    cleanup: () => vm.runInContext('stopMediaInput()', context),
  };
}

for (const kind of ['wav', 'mp3']) {
  for (const audioSource of ['system', 'mic', 'system_mic']) {
    test(`${kind.toUpperCase()} · ${audioSource} fonctionne avec une fenêtre vidéo indisponible`, async () => {
      const { calls, acquire, cleanup, videoTrack, systemTrack, micTrack } = setupCapture({ unavailable: true });
      await acquire(kind, audioSource);
      const system = audioSource !== 'mic';
      const microphone = audioSource !== 'system';
      assert.equal(calls.display.length, Number(system));
      assert.equal(calls.microphone.length, Number(microphone));
      assert.equal(calls.graphs[0].capturePcm, true);
      assert.equal(calls.graphs[0].system?.getAudioTracks()[0] === systemTrack, system);
      assert.equal(calls.graphs[0].mic?.getAudioTracks()[0] === micTrack, microphone);
      if (system) {
        assert.equal(calls.targets[0].systemAudioOnly, true);
        assert.equal(calls.targets[0].sourceId, undefined);
        assert.equal(videoTrack.readyState, 'ended');
      }
      if (microphone) assert.equal(calls.microphone[0].audio.deviceId.exact, 'test-mic');
      await cleanup();
      if (system) assert.equal(systemTrack.readyState, 'ended');
      if (microphone) assert.equal(micTrack.readyState, 'ended');
    });
  }
}

for (const audioSource of ['none', 'system', 'mic', 'system_mic']) {
  test(`VIDÉO · ${audioSource} garde la fenêtre et les flux demandés`, async () => {
    const { calls, acquire, cleanup, videoTrack } = setupCapture();
    await acquire('video', audioSource);
    const system = audioSource === 'system' || audioSource === 'system_mic';
    const microphone = audioSource === 'mic' || audioSource === 'system_mic';
    assert.equal(calls.targets[0].sourceId, 'window:42:0');
    assert.equal(Boolean(calls.targets[0].systemAudioOnly), false);
    assert.equal(Boolean(calls.display[0].audio), system);
    assert.equal(calls.microphone.length, Number(microphone));
    assert.equal(calls.graphs.length, Number(audioSource !== 'none'));
    if (calls.graphs.length) assert.equal(calls.graphs[0].capturePcm, false);
    assert.equal(videoTrack.readyState, 'live');
    assert.equal(videoTrack.constraints.width.max, 1280);
    await cleanup();
    assert.equal(videoTrack.readyState, 'ended');
  });
}

test('une vidéo avec une source indisponible est refusée avant d’ouvrir les flux', async () => {
  const { calls, acquire } = setupCapture({ unavailable: true });
  await assert.rejects(acquire('video', 'system_mic'), /source .*disponible/i);
  assert.equal(calls.display.length + calls.microphone.length, 0);
});

test('le mix ne continue pas avec le micro seul si le son du système est absent', async () => {
  const { calls, acquire, cleanup, videoTrack } = setupCapture({ missingSystemAudio: true });
  await assert.rejects(acquire('wav', 'system_mic'), /son du système/i);
  assert.equal(calls.microphone.length, 0);
  assert.equal(calls.graphs.length, 0);
  await cleanup();
  assert.equal(videoTrack.readyState, 'ended');
});

test('un micro mémorisé absent reste sélectionné sans basculer le mode audio', async () => {
  const { microphoneSelect, audioSelect, refreshMicrophones } = setupCapture();
  await refreshMicrophones('microphone-débranché');
  assert.equal(audioSelect.value, 'mic');
  assert.equal(microphoneSelect.value, 'microphone-débranché');
  assert.equal(microphoneSelect.options.find((option) => option.value === microphoneSelect.value).disabled, true);
});
