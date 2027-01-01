'use strict';

const api = window.screenWatcher;
const elements = {
  widget: document.querySelector('#widget'),
  recordButton: document.querySelector('#recordButton'),
  pauseButton: document.querySelector('#pauseButton'),
  settingsButton: document.querySelector('#settingsButton'),
  settingsPanel: document.querySelector('#settingsPanel'),
  modeBadge: document.querySelector('#modeBadge'),
  timer: document.querySelector('#timer'),
  status: document.querySelector('#status'),
  version: document.querySelector('#version'),
  videoFormat: document.querySelector('#videoFormat'),
  source: document.querySelector('#source'),
  refreshSources: document.querySelector('#refreshSources'),
  audioSource: document.querySelector('#audioSource'),
  microphone: document.querySelector('#microphone'),
  micField: document.querySelector('#micField'),
  micGainField: document.querySelector('#micGainField'),
  micGain: document.querySelector('#micGain'),
  micGainValue: document.querySelector('#micGainValue'),
  resolution: document.querySelector('#resolution'),
  fps: document.querySelector('#fps'),
  countdown: document.querySelector('#countdown'),
  captureCursor: document.querySelector('#captureCursor'),
  fadeDuringRecording: document.querySelector('#fadeDuringRecording'),
  fadeWhenInactive: document.querySelector('#fadeWhenInactive'),
  showTimer: document.querySelector('#showTimer'),
  launchAtStartup: document.querySelector('#launchAtStartup'),
  notifications: document.querySelector('#notifications'),
  globalShortcut: document.querySelector('#globalShortcut'),
  shortcutTitle: document.querySelector('#shortcutTitle'),
  shortcutHint: document.querySelector('#shortcutHint'),
  advancedOptions: document.querySelector('#advancedOptions'),
  outputDirectory: document.querySelector('#outputDirectory'),
  chooseOutput: document.querySelector('#chooseOutput'),
  openOutput: document.querySelector('#openOutput'),
  quitButton: document.querySelector('#quitButton'),
  lastFile: document.querySelector('#lastFile'),
  lastFileName: document.querySelector('#lastFileName'),
  revealFile: document.querySelector('#revealFile'),
  toast: document.querySelector('#toast'),
};

const VIDEO_LABELS = {
  mp4_h264: 'H.264',
  mp4_hevc: 'HEVC',
  mkv_h264: 'MKV',
  webm_vp9: 'WEBM',
};

let preferences;
let expanded = false;
let phase = 'idle';
let hovered = false;
let displayStream;
let microphoneStream;
let recorderStream;
let mediaRecorder;
let audioGraph;
let uploadChain = Promise.resolve();
let recordingStartedAt = 0;
let timerHandle;
let pausedAt = 0;
let totalPausedTime = 0;
let finalElapsedTime = 0;
let lastOutputPath;
let toastHandle;
let countdownToken = 0;
let stopping = false;
let startPending = false;

function selectedKind() {
  return document.querySelector('input[name="kind"]:checked').value;
}

function formatElapsed(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return hours ? [hours, minutes, remainder].map((value) => String(value).padStart(2, '0')).join(':') : `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

function currentElapsedTime() {
  if (!recordingStartedAt) return finalElapsedTime;
  const end = pausedAt || Date.now();
  return Math.max(0, end - recordingStartedAt - totalPausedTime);
}

function basename(filePath) {
  return filePath.split(/[\\/]/).pop();
}

function showToast(message) {
  clearTimeout(toastHandle);
  elements.toast.textContent = String(message).replace(/^Error:\s*/, '').split('\n')[0];
  elements.toast.classList.add('visible');
  toastHandle = setTimeout(() => elements.toast.classList.remove('visible'), 5200);
}

function syncPresentation() {
  const captureVisible = ['arming', 'countdown', 'recording', 'paused', 'encoding'].includes(phase);
  api.setPresentation({
    recording: captureVisible,
    success: phase === 'success',
    hovered,
    settingsOpen: expanded,
  }).catch(() => {});
}

function updateShortcutStatus(registered = false) {
  elements.shortcutTitle.textContent = 'Raccourci Ctrl + *';
  if (!elements.globalShortcut.checked) elements.shortcutHint.textContent = 'Désactivé';
  else if (registered) elements.shortcutHint.textContent = 'Actif · touche * ou pavé numérique';
  else elements.shortcutHint.textContent = 'Indisponible · déjà utilisé par une autre application';
}

function updateKindUi() {
  const kind = selectedKind();
  if (kind !== 'video' && elements.audioSource.value === 'none') elements.audioSource.value = 'system';
  const micEnabled = elements.audioSource.value === 'mic' || elements.audioSource.value === 'system_mic';
  elements.modeBadge.textContent = kind === 'video' ? VIDEO_LABELS[elements.videoFormat.value] : kind.toUpperCase();
  elements.widget.classList.toggle('audio-mode', kind !== 'video');
  elements.widget.classList.toggle('timer-hidden', !elements.showTimer.checked);
  elements.micField.hidden = !micEnabled;
  elements.micGainField.hidden = !micEnabled;
  elements.micGainValue.textContent = `${elements.micGain.value} %`;
  if (phase === 'idle') elements.status.textContent = kind === 'video' ? 'Prêt à sampler' : 'Prêt à capter l’audio';
  if (expanded) api.resize(true, desiredExpandedHeight()).catch(() => {});
}

function desiredExpandedHeight() {
  if (elements.advancedOptions.open) return 560;
  return selectedKind() === 'video' ? 450 : 370;
}

function setPhase(nextPhase, statusText) {
  phase = nextPhase;
  for (const state of ['recording', 'paused', 'encoding', 'countdown', 'success']) {
    elements.widget.classList.toggle(state, phase === state);
  }
  const idleOnly = phase === 'idle' && !expanded;
  elements.widget.classList.toggle('idle-shell', idleOnly);
  elements.widget.classList.toggle('busy', phase !== 'idle');
  elements.recordButton.setAttribute('aria-disabled', String(phase === 'arming' || phase === 'encoding' || phase === 'success'));
  elements.pauseButton.hidden = phase !== 'recording' && phase !== 'paused';
  elements.pauseButton.setAttribute('aria-label', phase === 'paused' ? 'Reprendre' : 'Mettre en pause');
  elements.pauseButton.title = phase === 'paused' ? 'Reprendre' : 'Pause';
  elements.recordButton.setAttribute('aria-label', phase === 'recording' || phase === 'paused' ? "Arrêter l'enregistrement" : phase === 'countdown' ? 'Annuler le décompte' : "Démarrer l'enregistrement");
  if (statusText) elements.status.textContent = statusText;
  api.setWidgetMode(idleOnly ? 'idle' : 'active').catch(() => {});
  syncPresentation();
}

function startTimer() {
  recordingStartedAt = Date.now();
  pausedAt = 0;
  totalPausedTime = 0;
  finalElapsedTime = 0;
  elements.timer.textContent = '00:00';
  clearInterval(timerHandle);
  timerHandle = setInterval(() => {
    elements.timer.textContent = formatElapsed(currentElapsedTime());
    elements.recordButton.title = `Capture · ${formatElapsed(currentElapsedTime())}`;
  }, 1000);
}

function stopTimer() {
  finalElapsedTime = currentElapsedTime();
  recordingStartedAt = 0;
  pausedAt = 0;
  totalPausedTime = 0;
  clearInterval(timerHandle);
  timerHandle = null;
  elements.timer.textContent = formatElapsed(finalElapsedTime);
}

async function toggleSettings(force) {
  if (phase !== 'idle') return;
  expanded = typeof force === 'boolean' ? force : !expanded;
  elements.widget.classList.toggle('expanded', expanded);
  elements.widget.classList.toggle('idle-shell', !expanded);
  elements.settingsPanel.setAttribute('aria-hidden', String(!expanded));
  elements.settingsButton.setAttribute('aria-label', expanded ? 'Fermer les réglages' : 'Ouvrir les réglages');
  if (expanded) await api.setWidgetMode('active');
  await api.resize(expanded, desiredExpandedHeight());
  if (!expanded) await api.setWidgetMode('idle');
  if (expanded) {
    if (selectedKind() === 'video') refreshSources().catch(() => {});
    refreshMicrophones().catch(() => {});
  }
  syncPresentation();
}

function selectedSourceData() {
  const option = elements.source.selectedOptions[0];
  return {
    sourceId: option?.value || '',
    displayId: option?.dataset.displayId || '',
  };
}

function readPreferences() {
  const source = selectedSourceData();
  return {
    kind: selectedKind(),
    videoFormat: elements.videoFormat.value,
    resolution: elements.resolution.value,
    fps: Number(elements.fps.value),
    quality: 'high',
    ...source,
    audioSource: elements.audioSource.value,
    micDeviceId: elements.microphone.value || 'default',
    micGain: Number(elements.micGain.value),
    captureCursor: elements.captureCursor.checked,
    countdown: Number(elements.countdown.value),
    showTimer: elements.showTimer.checked,
    fadeDuringRecording: elements.fadeDuringRecording.checked,
    fadeWhenInactive: elements.fadeWhenInactive.checked,
    notifications: elements.notifications.checked,
    globalShortcut: elements.globalShortcut.checked,
    launchAtStartup: elements.launchAtStartup.checked,
  };
}

async function savePreferences() {
  if (selectedKind() !== 'video' && elements.audioSource.value === 'none') elements.audioSource.value = 'system';
  preferences = await api.savePreferences(readPreferences());
  updateShortcutStatus(preferences.shortcutRegistered);
  updateKindUi();
  return preferences;
}

async function refreshSources(providedSources) {
  const sources = providedSources || await api.getCaptureSources();
  const previous = selectedSourceData();
  const target = previous.sourceId || previous.displayId
    ? previous
    : { sourceId: preferences?.sourceId, displayId: preferences?.displayId };
  elements.source.replaceChildren();
  const screens = document.createElement('optgroup');
  screens.label = 'Écrans';
  const windows = document.createElement('optgroup');
  windows.label = 'Fenêtres ouvertes';
  for (const source of sources) {
    const option = document.createElement('option');
    option.value = source.id;
    option.dataset.displayId = source.displayId;
    option.textContent = source.name;
    (source.type === 'screen' ? screens : windows).append(option);
  }
  if (screens.children.length) elements.source.append(screens);
  if (windows.children.length) elements.source.append(windows);
  const source = window.captureOptions.chooseCaptureSource(sources, target);
  if (source) elements.source.value = source.id;
  else {
    const unavailable = document.createElement('option');
    unavailable.value = target.sourceId || '';
    unavailable.dataset.displayId = target.displayId || '';
    unavailable.dataset.unavailable = 'true';
    unavailable.textContent = target.sourceId || target.displayId
      ? 'Source indisponible : en choisir une autre'
      : 'Choisir une source disponible';
    unavailable.disabled = true;
    elements.source.prepend(unavailable);
    unavailable.selected = true;
  }
}

async function refreshMicrophones(preferredId = elements.microphone.value || preferences?.micDeviceId || 'default') {
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  const microphones = devices.filter((device) => device.kind === 'audioinput');
  elements.microphone.replaceChildren();
  const defaultOption = document.createElement('option');
  defaultOption.value = 'default';
  defaultOption.textContent = microphones.length ? 'Microphone par défaut' : 'Aucun microphone détecté';
  elements.microphone.append(defaultOption);
  microphones.forEach((device, index) => {
    if (!device.deviceId || device.deviceId === 'default') return;
    const option = document.createElement('option');
    option.value = device.deviceId;
    option.textContent = device.label || `Microphone ${index + 1}`;
    elements.microphone.append(option);
  });
  if (![...elements.microphone.options].some((option) => option.value === preferredId)) {
    const unavailable = document.createElement('option');
    unavailable.value = preferredId;
    unavailable.textContent = 'Microphone choisi indisponible';
    unavailable.disabled = true;
    elements.microphone.append(unavailable);
  }
  elements.microphone.value = preferredId;
}

function selectVideoMimeType(videoFormat) {
  const codecs = videoFormat === 'webm_vp9' ? ['vp9', 'vp8'] : ['vp8', 'vp9'];
  const candidates = codecs.flatMap((codec) => [`video/webm;codecs=${codec},opus`, `video/webm;codecs=${codec}`]);
  candidates.push('video/webm');
  return candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate)) || '';
}

function videoBitrate(stream, fps) {
  const settings = stream.getVideoTracks()[0]?.getSettings() || {};
  const pixels = (settings.width || 1920) * (settings.height || 1080);
  return Math.round(Math.max(1_500_000, Math.min(55_000_000, pixels * fps * 0.16)));
}

function enqueueChunk(arrayBufferPromise) {
  uploadChain = uploadChain.then(async () => api.writeChunk(await arrayBufferPromise));
  uploadChain.catch((error) => showToast(error.message));
}

function floatToPcm16(inputBuffer, channels = 2) {
  const frames = inputBuffer.length;
  const output = new ArrayBuffer(frames * channels * 2);
  const view = new DataView(output);
  const availableChannels = Math.max(1, inputBuffer.numberOfChannels);
  const channelData = Array.from({ length: channels }, (_, channel) => inputBuffer.getChannelData(Math.min(channel, availableChannels - 1)));
  let offset = 0;
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      const sample = Math.max(-1, Math.min(1, channelData[channel][frame]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return output;
}

async function prepareAudioGraph(systemStream, micStream, micGain, capturePcm) {
  const context = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 });
  await context.resume();
  const mixBus = context.createGain();
  mixBus.channelCount = 2;
  mixBus.channelCountMode = 'explicit';
  mixBus.channelInterpretation = 'speakers';
  const sources = [];

  const connectStream = (stream, gainValue) => {
    if (!stream?.getAudioTracks().length) return;
    const source = context.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
    const gain = context.createGain();
    gain.gain.value = gainValue;
    source.connect(gain);
    gain.connect(mixBus);
    sources.push(source, gain);
  };
  connectStream(systemStream, 1);
  connectStream(micStream, micGain / 100);
  if (!sources.length) {
    await context.close();
    throw new Error('Aucune source audio disponible.');
  }

  const destination = context.createMediaStreamDestination();
  mixBus.connect(destination);
  const graph = { context, mixBus, destination, sources, channels: 2 };
  if (capturePcm) {
    graph.processor = context.createScriptProcessor(4096, 2, 2);
    graph.silentGain = context.createGain();
    graph.silentGain.gain.value = 0;
    mixBus.connect(graph.processor);
    graph.processor.connect(graph.silentGain);
    graph.silentGain.connect(context.destination);
  }
  return graph;
}

function beginPcmCapture(graph) {
  graph.processor.onaudioprocess = (event) => {
    if (phase !== 'recording') return;
    enqueueChunk(Promise.resolve(floatToPcm16(event.inputBuffer, graph.channels)));
  };
}

function usesSystemAudio(audioSource) {
  return audioSource === 'system' || audioSource === 'system_mic';
}

function usesMicrophone(audioSource) {
  return audioSource === 'mic' || audioSource === 'system_mic';
}

async function acquireCaptureStreams(settings) {
  const needsVideo = settings.kind === 'video';
  const needsSystem = usesSystemAudio(settings.audioSource);
  const needsMicrophone = usesMicrophone(settings.audioSource);
  const inputTracks = [];
  const unavailableVideo = 'La source vidéo n’est plus disponible. Actualisez les sources ou sélectionnez-en une autre.';
  const unavailableSystem = 'Son du système indisponible. Vérifiez le périphérique de sortie audio de Windows.';
  const audioConstraints = {
    channelCount: { ideal: 2 },
    sampleRate: { ideal: 48000 },
    autoGainControl: false,
    echoCancellation: false,
    noiseSuppression: false,
  };

  if (needsVideo || needsSystem) {
    if (needsVideo && elements.source.selectedOptions[0]?.dataset.unavailable) throw new Error(unavailableVideo);
    await api.setCaptureTarget(needsVideo
      ? { sourceId: settings.sourceId, displayId: settings.displayId }
      : { systemAudioOnly: true });
    try {
      displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: needsVideo ? {
          frameRate: { ideal: settings.fps, max: settings.fps },
          cursor: settings.captureCursor ? 'always' : 'never',
        } : true,
        audio: needsSystem ? audioConstraints : false,
      });
    } catch (error) {
      throw new Error(needsVideo
        ? 'La source vidéo est indisponible ou l’accès a été refusé. Vérifiez la source et les autorisations Windows.'
        : unavailableSystem, { cause: error });
    }

    const videoTrack = displayStream.getVideoTracks()[0];
    if (needsVideo) {
      if (!videoTrack || videoTrack.readyState === 'ended') throw new Error(unavailableVideo);
      inputTracks.push(videoTrack);
      const native = videoTrack.getSettings();
      const size = window.captureOptions.captureSize(settings.resolution, native.width || 1920, native.height || 1080);
      if (size) await videoTrack.applyConstraints({
        width: { max: size.width }, height: { max: size.height },
        frameRate: { ideal: settings.fps, max: settings.fps },
      });
    } else {
      videoTrack?.stop();
    }
    if (needsSystem) {
      const audioTrack = displayStream.getAudioTracks()[0];
      if (!audioTrack || audioTrack.readyState === 'ended') throw new Error(unavailableSystem);
      inputTracks.push(audioTrack);
      await audioTrack.applyConstraints(audioConstraints).catch(() => {});
    }
  }

  if (needsMicrophone) {
    const unavailableMic = 'Microphone indisponible. Rebranchez-le ou choisissez un autre microphone dans les réglages.';
    try {
      microphoneStream = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: {
          ...audioConstraints,
          deviceId: settings.micDeviceId && settings.micDeviceId !== 'default' ? { exact: settings.micDeviceId } : undefined,
        },
      });
    } catch (error) {
      throw new Error(error.name === 'NotAllowedError'
        ? 'Accès au microphone refusé. Vérifiez les autorisations de confidentialité dans Windows.'
        : unavailableMic, { cause: error });
    }
    const micTrack = microphoneStream.getAudioTracks()[0];
    if (!micTrack || micTrack.readyState === 'ended') throw new Error(unavailableMic);
    inputTracks.push(micTrack);
    await refreshMicrophones().catch(() => {});
  }

  if (needsSystem || needsMicrophone) {
    audioGraph = await prepareAudioGraph(needsSystem ? displayStream : null, microphoneStream, settings.micGain, !needsVideo);
  }
  return inputTracks;
}

async function runCountdown(seconds) {
  if (!seconds) return true;
  const token = ++countdownToken;
  setPhase('countdown', `Départ dans ${seconds}…`);
  for (let remaining = seconds; remaining > 0; remaining -= 1) {
    elements.timer.textContent = `00:0${remaining}`;
    elements.status.textContent = `Départ dans ${remaining}… · cliquer pour annuler`;
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (token !== countdownToken) return false;
  }
  return true;
}

async function startRecording() {
  if (startPending) return;
  startPending = true;
  try {
    const settings = await savePreferences();
    if (expanded) await toggleSettings(false);
    setPhase('arming', 'Préparation des sources…');
    uploadChain = Promise.resolve();
    stopping = false;
    const inputTracks = await acquireCaptureStreams(settings);
    if (!await runCountdown(settings.countdown)) {
      await cleanupCapture();
      setPhase('idle', 'Capture annulée');
      return;
    }

    if (settings.kind === 'video') {
      const tracks = [...displayStream.getVideoTracks(), ...(audioGraph?.destination.stream.getAudioTracks() || [])];
      recorderStream = new MediaStream(tracks);
      const mimeType = selectVideoMimeType(settings.videoFormat);
      const recorderOptions = { videoBitsPerSecond: videoBitrate(displayStream, settings.fps), audioBitsPerSecond: 256_000 };
      if (mimeType) recorderOptions.mimeType = mimeType;
      mediaRecorder = new MediaRecorder(recorderStream, recorderOptions);
      mediaRecorder.addEventListener('dataavailable', (event) => {
        if (event.data?.size) enqueueChunk(event.data.arrayBuffer());
      });
      mediaRecorder.addEventListener('error', (event) => showToast(event.error?.message || 'Erreur du moteur vidéo.'));
    }

    await api.startRecording({
      ...settings,
      sampleRate: audioGraph?.context.sampleRate || 48000,
      channels: audioGraph?.channels || 2,
    });
    if (inputTracks.some((track) => track.readyState === 'ended')) {
      throw new Error('Une source s’est interrompue avant le démarrage. Vérifiez vos sources et réessayez.');
    }
    setPhase('recording', settings.kind === 'video' ? `${settings.fps} FPS · ${settings.resolution === 'auto' ? 'natif' : `${settings.resolution}p max.`}` : settings.kind === 'wav' ? 'PCM 48 kHz · stéréo' : 'MP3 320 kb/s · stéréo');
    if (mediaRecorder) mediaRecorder.start(1000);
    else beginPcmCapture(audioGraph);
    startTimer();

    for (const track of inputTracks) {
      track.addEventListener('ended', () => {
        if (!stopping && (phase === 'recording' || phase === 'paused')) stopRecording();
      }, { once: true });
    }
  } catch (error) {
    await cleanupCapture();
    await api.abortRecording().catch(() => {});
    setPhase('idle', 'Capture annulée');
    showToast(error.message || error);
  } finally {
    startPending = false;
  }
}

async function stopMediaInput() {
  try {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      await new Promise((resolve) => {
        mediaRecorder.addEventListener('stop', resolve, { once: true });
        mediaRecorder.stop();
      });
    }
  } finally {
    mediaRecorder = null;
    recorderStream = null;
    displayStream?.getTracks().forEach((track) => track.stop());
    microphoneStream?.getTracks().forEach((track) => track.stop());
    displayStream = null;
    microphoneStream = null;
    const graph = audioGraph;
    audioGraph = null;
    if (graph) {
      if (graph.processor) graph.processor.onaudioprocess = null;
      graph.destination.stream.getTracks().forEach((track) => track.stop());
      await graph.context.close();
    }
  }
}

async function cleanupCapture() {
  stopping = true;
  try { await stopMediaInput(); } catch { /* nettoyage au mieux */ }
  stopTimer();
}

async function stopRecording() {
  if (stopping) return;
  stopping = true;
  setPhase('encoding', 'Finalisation du fichier…');
  stopTimer();
  try {
    await stopMediaInput();
    await uploadChain;
    const result = await api.stopRecording();
    lastOutputPath = result.outputPath;
    elements.lastFileName.textContent = basename(lastOutputPath);
    elements.lastFile.hidden = false;
    setPhase('success', 'Capture enregistrée');
    await new Promise((resolve) => setTimeout(resolve, 2000));
    setPhase('idle', 'Prêt à sampler');
  } catch (error) {
    await api.abortRecording().catch(() => {});
    setPhase('encoding', 'Échec de l’export');
    showToast(error.message || error);
    await new Promise((resolve) => setTimeout(resolve, 2200));
    setPhase('idle', 'Prêt à sampler');
  } finally {
    stopping = false;
  }
}

function togglePause() {
  if (phase === 'recording') {
    if (mediaRecorder?.state === 'recording') mediaRecorder.pause();
    pausedAt = Date.now();
    setPhase('paused', 'En pause');
  } else if (phase === 'paused') {
    if (mediaRecorder?.state === 'paused') mediaRecorder.resume();
    totalPausedTime += Date.now() - pausedAt;
    pausedAt = 0;
    setPhase('recording', 'Capture reprise');
  }
}

async function toggleRecording() {
  if (phase === 'idle') await startRecording();
  else if (phase === 'countdown') {
    countdownToken += 1;
    elements.status.textContent = 'Annulation…';
  } else if (phase === 'recording' || phase === 'paused') await stopRecording();
}

async function initialize() {
  const info = await api.getInfo();
  preferences = info.preferences;
  elements.version.textContent = `v${info.version}`;
  elements.outputDirectory.textContent = info.outputDirectory;
  elements.outputDirectory.title = info.outputDirectory;
  elements.videoFormat.value = preferences.videoFormat;
  elements.resolution.value = preferences.resolution;
  elements.fps.value = String(preferences.fps);
  elements.audioSource.value = preferences.audioSource;
  elements.micGain.value = String(preferences.micGain);
  elements.countdown.value = String(preferences.countdown);
  elements.captureCursor.checked = preferences.captureCursor;
  elements.fadeDuringRecording.checked = preferences.fadeDuringRecording;
  elements.fadeWhenInactive.checked = preferences.fadeWhenInactive;
  elements.showTimer.checked = preferences.showTimer;
  elements.launchAtStartup.checked = preferences.launchAtStartup;
  elements.notifications.checked = preferences.notifications;
  elements.globalShortcut.checked = preferences.globalShortcut;
  updateShortcutStatus(info.shortcutRegistered);
  document.querySelector(`input[name="kind"][value="${preferences.kind}"]`).checked = true;
  await refreshSources(info.sources);
  await refreshMicrophones(preferences.micDeviceId).catch(() => {});
  updateKindUi();
  setPhase('idle', preferences.kind === 'video' ? 'Prêt à sampler' : 'Prêt à capter l’audio');
  syncPresentation();
}

let dragFrame;
let dragPoint;
const buttonGesture = window.createButtonGesture({
  drag(action, point) {
    if (action === 'move') {
      dragPoint = point;
      if (!dragFrame) dragFrame = requestAnimationFrame(() => {
        dragFrame = null;
        api.dragWidget('move', dragPoint);
      });
    } else {
      cancelAnimationFrame(dragFrame);
      dragFrame = null;
      api.dragWidget(action, point);
      elements.recordButton.classList.toggle('dragging', action === 'start');
    }
  },
  menu: () => { if (phase === 'idle') toggleSettings(); },
});
elements.recordButton.addEventListener('pointerdown', (event) => {
  if (buttonGesture.down(event)) elements.recordButton.setPointerCapture(event.pointerId);
});
elements.recordButton.addEventListener('pointermove', (event) => buttonGesture.move(event));
elements.recordButton.addEventListener('pointerup', (event) => buttonGesture.up(event));
elements.recordButton.addEventListener('pointercancel', (event) => buttonGesture.up(event, true));
elements.recordButton.addEventListener('lostpointercapture', (event) => buttonGesture.up(event, true));
elements.recordButton.addEventListener('click', () => { if (!buttonGesture.consumeClick()) toggleRecording(); });
elements.recordButton.addEventListener('contextmenu', (event) => {
  event.preventDefault();
});
elements.pauseButton.addEventListener('click', togglePause);
elements.settingsButton.addEventListener('click', () => toggleSettings());
document.querySelectorAll('input[name="kind"]').forEach((input) => input.addEventListener('change', async () => {
  if (selectedKind() === 'video') await refreshSources().catch(() => {});
  await savePreferences();
}));
[
  elements.videoFormat,
  elements.source,
  elements.audioSource,
  elements.microphone,
  elements.resolution,
  elements.fps,
  elements.countdown,
  elements.captureCursor,
  elements.fadeDuringRecording,
  elements.fadeWhenInactive,
  elements.showTimer,
  elements.launchAtStartup,
  elements.notifications,
  elements.globalShortcut,
].forEach((element) => element.addEventListener('change', savePreferences));
elements.micGain.addEventListener('input', () => { elements.micGainValue.textContent = `${elements.micGain.value} %`; });
elements.micGain.addEventListener('change', savePreferences);
elements.advancedOptions.addEventListener('toggle', () => {
  if (expanded) api.resize(true, desiredExpandedHeight()).catch(() => {});
});
elements.refreshSources.addEventListener('click', async () => {
  try {
    await refreshSources();
    await savePreferences();
  } catch {
    showToast('Impossible d’actualiser les sources vidéo. Réessayez.');
  }
});
elements.chooseOutput.addEventListener('click', async () => {
  const directory = await api.chooseOutput();
  elements.outputDirectory.textContent = directory;
  elements.outputDirectory.title = directory;
});
elements.openOutput.addEventListener('click', () => api.openOutput());
elements.revealFile.addEventListener('click', () => lastOutputPath && api.revealFile(lastOutputPath));
elements.quitButton.addEventListener('click', async () => {
  try { await api.quit(); } catch (error) { showToast(error.message); }
});

elements.widget.addEventListener('mouseenter', () => { hovered = true; syncPresentation(); });
elements.widget.addEventListener('mouseleave', () => { hovered = false; syncPresentation(); });

api.onStatus((status) => {
  if (status.phase === 'encoding') elements.status.textContent = status.time ? `Finalisation · ${status.time}` : 'Finalisation…';
  if (status.phase === 'warning') showToast(status.message);
});
api.onToggleRequest(toggleRecording);

window.addEventListener('beforeunload', () => {
  displayStream?.getTracks().forEach((track) => track.stop());
  microphoneStream?.getTracks().forEach((track) => track.stop());
});

initialize().catch((error) => showToast(error.message || error));
