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
let availableMicrophoneCount = 0;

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
  if (elements.advancedOptions.open) return 720;
  return selectedKind() === 'video' ? 720 : 560;
}

function setPhase(nextPhase, statusText) {
  phase = nextPhase;
  for (const state of ['recording', 'paused', 'encoding', 'countdown', 'success']) {
    elements.widget.classList.toggle(state, phase === state);
  }
  const idleOnly = phase === 'idle' && !expanded;
  elements.widget.classList.toggle('idle-shell', idleOnly);
  elements.widget.classList.toggle('busy', phase !== 'idle');
  elements.recordButton.disabled = phase === 'arming' || phase === 'encoding' || phase === 'success';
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
  }, 250);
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
    refreshSources().catch(() => {});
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
  const preferredId = elements.source.value || preferences?.sourceId;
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
  const preferredExists = [...elements.source.options].some((option) => option.value === preferredId);
  if (preferredExists) elements.source.value = preferredId;
  else {
    const primary = sources.find((source) => source.primary) || sources.find((source) => source.type === 'screen');
    if (primary) elements.source.value = primary.id;
  }
}

async function refreshMicrophones() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const microphones = devices.filter((device) => device.kind === 'audioinput');
  availableMicrophoneCount = microphones.filter((device) => device.deviceId !== 'default').length || microphones.length;
  const preferredId = elements.microphone.value || preferences?.micDeviceId || 'default';
  elements.microphone.replaceChildren();
  const defaultOption = document.createElement('option');
  defaultOption.value = 'default';
  defaultOption.textContent = availableMicrophoneCount ? 'Microphone par défaut' : 'Aucun microphone détecté';
  elements.microphone.append(defaultOption);
  microphones.forEach((device, index) => {
    if (device.deviceId === 'default') return;
    const option = document.createElement('option');
    option.value = device.deviceId;
    option.textContent = device.label || `Microphone ${index + 1}`;
    elements.microphone.append(option);
  });
  if ([...elements.microphone.options].some((option) => option.value === preferredId)) elements.microphone.value = preferredId;
  for (const value of ['system_mic', 'mic']) {
    const option = [...elements.audioSource.options].find((item) => item.value === value);
    if (option) option.disabled = availableMicrophoneCount === 0;
  }
  if (!availableMicrophoneCount && usesMicrophone(elements.audioSource.value)) {
    elements.audioSource.value = 'system';
    updateKindUi();
  }
  return availableMicrophoneCount;
}

function preferredCaptureSize(resolution) {
  if (resolution === '1080') return { width: 1920, height: 1080 };
  if (resolution === '2160') return { width: 3840, height: 2160 };
  return {};
}

function selectVideoMimeType() {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm',
  ];
  return candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate)) || '';
}

function videoBitrate(stream, fps) {
  const settings = stream.getVideoTracks()[0]?.getSettings() || {};
  const pixels = (settings.width || 1920) * (settings.height || 1080);
  const base = pixels >= 3840 * 2000 ? 36_000_000 : pixels >= 2560 * 1400 ? 24_000_000 : 14_000_000;
  return Math.round(base * (fps >= 60 ? 1.55 : 1));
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
  const needsSystem = usesSystemAudio(settings.audioSource);
  const needsMicrophone = usesMicrophone(settings.audioSource);
  const needsDisplay = settings.kind === 'video' || needsSystem;
  const audioConstraints = {
    channelCount: { ideal: 2 },
    sampleRate: { ideal: 48000 },
    autoGainControl: false,
    echoCancellation: false,
    noiseSuppression: false,
  };

  if (needsDisplay) {
    await api.setCaptureTarget({ sourceId: settings.sourceId, displayId: settings.displayId });
    const size = preferredCaptureSize(settings.resolution);
    displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        width: size.width ? { ideal: size.width } : undefined,
        height: size.height ? { ideal: size.height } : undefined,
        frameRate: { ideal: settings.fps, max: settings.fps },
        cursor: settings.captureCursor ? 'always' : 'never',
      },
      audio: needsSystem ? audioConstraints : false,
    });
    const audioTrack = displayStream.getAudioTracks()[0];
    if (audioTrack) await audioTrack.applyConstraints(audioConstraints).catch(() => {});
  }

  if (needsMicrophone) {
    microphoneStream = await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: {
        ...audioConstraints,
        deviceId: settings.micDeviceId && settings.micDeviceId !== 'default' ? { exact: settings.micDeviceId } : undefined,
      },
    });
    await refreshMicrophones().catch(() => {});
  }

  if (settings.kind === 'video' && !displayStream?.getVideoTracks().length) throw new Error('Aucune source vidéo disponible.');
  if (settings.audioSource !== 'none') {
    audioGraph = await prepareAudioGraph(needsSystem ? displayStream : null, needsMicrophone ? microphoneStream : null, settings.micGain, settings.kind !== 'video');
  }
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
  const settings = await savePreferences();
  if (expanded) await toggleSettings(false);
  setPhase('arming', 'Préparation des sources…');
  uploadChain = Promise.resolve();
  stopping = false;

  try {
    await acquireCaptureStreams(settings);
    if (!await runCountdown(settings.countdown)) {
      await cleanupCapture();
      setPhase('idle', 'Capture annulée');
      return;
    }

    if (settings.kind === 'video') {
      const tracks = [...displayStream.getVideoTracks(), ...(audioGraph?.destination.stream.getAudioTracks() || [])];
      recorderStream = new MediaStream(tracks);
      const mimeType = selectVideoMimeType();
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
    setPhase('recording', settings.kind === 'video' ? `${settings.fps} FPS · ${settings.resolution === 'auto' ? 'natif' : `${settings.resolution}p max.`}` : settings.kind === 'wav' ? 'PCM 48 kHz · stéréo' : 'MP3 320 kb/s · stéréo');
    if (mediaRecorder) mediaRecorder.start(1000);
    else beginPcmCapture(audioGraph);
    startTimer();

    displayStream?.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (!stopping && (phase === 'recording' || phase === 'paused')) stopRecording();
    }, { once: true });
  } catch (error) {
    await cleanupCapture();
    await api.abortRecording().catch(() => {});
    setPhase('idle', 'Capture annulée');
    const message = error.name === 'NotFoundError' ? 'Aucun microphone compatible n’est détecté.' : error.name === 'NotAllowedError' ? 'L’accès à cette source a été refusé par Windows.' : error.message || error;
    showToast(message);
  }
}

async function stopMediaInput() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    await new Promise((resolve) => {
      mediaRecorder.addEventListener('stop', resolve, { once: true });
      mediaRecorder.stop();
    });
  }
  mediaRecorder = null;
  recorderStream = null;

  if (audioGraph) {
    if (audioGraph.processor) audioGraph.processor.onaudioprocess = null;
    await audioGraph.context.close();
    audioGraph = null;
  }
  displayStream?.getTracks().forEach((track) => track.stop());
  microphoneStream?.getTracks().forEach((track) => track.stop());
  displayStream = null;
  microphoneStream = null;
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
  await refreshMicrophones().catch(() => {});
  if (!availableMicrophoneCount && usesMicrophone(preferences.audioSource)) {
    elements.audioSource.value = 'system';
    preferences = await api.savePreferences(readPreferences());
  }
  elements.microphone.value = [...elements.microphone.options].some((option) => option.value === preferences.micDeviceId) ? preferences.micDeviceId : 'default';
  updateKindUi();
  setPhase('idle', preferences.kind === 'video' ? 'Prêt à sampler' : 'Prêt à capter l’audio');
  syncPresentation();
}

elements.recordButton.addEventListener('click', toggleRecording);
elements.recordButton.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  if (phase === 'idle') toggleSettings(true);
});
elements.pauseButton.addEventListener('click', togglePause);
elements.settingsButton.addEventListener('click', () => toggleSettings());
document.querySelectorAll('input[name="kind"]').forEach((input) => input.addEventListener('change', savePreferences));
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
  await refreshSources();
  await savePreferences();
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
