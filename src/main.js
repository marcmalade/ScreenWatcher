'use strict';

const path = require('node:path');
const fs = require('node:fs');
const {
  app,
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  screen,
  session,
  shell,
} = require('electron');
const { RecordingSession } = require('./lib/recording-session');
const { resolveFfmpegPath } = require('./lib/ffmpeg');
const { StateStore } = require('./lib/state-store');
const { resolutions, chooseCaptureSource } = require('./renderer/capture-options');

const IDLE_SIZE = 72;
const COMPACT_HEIGHT = 78;
const EXPANDED_HEIGHT = 560;
const WINDOW_WIDTH = 310;
const COMPACT_WIDTH = 280;
const RECORD_SHORTCUTS = ['Control+*', 'Control+nummult'];
const DEFAULT_PREFERENCES = Object.freeze({
  kind: 'video',
  videoFormat: 'mp4_h264',
  resolution: 'auto',
  fps: 30,
  quality: 'high',
  sourceId: '',
  displayId: '',
  audioSource: 'system',
  micDeviceId: 'default',
  micGain: 80,
  captureCursor: true,
  countdown: 0,
  showTimer: false,
  fadeDuringRecording: true,
  fadeWhenInactive: true,
  notifications: true,
  globalShortcut: true,
  launchAtStartup: true,
});

let mainWindow;
let tray;
let store;
let activeRecording;
let pendingDisplayCapture;
let gpuInfo = {};
let isQuitting = false;
let compactPositionBeforeExpand;
let movingProgrammatically = false;
let windowExpanded = false;
let windowHovered = false;
let windowFocused = true;
let rendererRecording = false;
let rendererSuccess = false;
let settingsOpen = false;
let widgetMode = 'idle';
let shortcutRegistered = false;
let widgetDrag;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

function defaultOutputDirectory() {
  return path.join(app.getPath('videos'), 'ScreenWatcher');
}

function booleanPreference(value, fallback) {
  return value === undefined ? fallback : Boolean(value);
}

function validatePreferences(input = {}) {
  const validKinds = ['video', 'wav', 'mp3'];
  const validFormats = ['mp4_h264', 'mp4_hevc', 'mkv_h264', 'webm_vp9'];
  const validResolutions = ['auto', ...Object.keys(resolutions)];
  const validFps = [30, 60];
  const validAudioSources = ['system', 'system_mic', 'mic', 'none'];
  const validCountdowns = [0, 3, 5];
  const defaults = DEFAULT_PREFERENCES;
  return {
    kind: validKinds.includes(input.kind) ? input.kind : defaults.kind,
    videoFormat: validFormats.includes(input.videoFormat) ? input.videoFormat : defaults.videoFormat,
    resolution: validResolutions.includes(input.resolution) ? input.resolution : defaults.resolution,
    fps: validFps.includes(Number(input.fps)) ? Number(input.fps) : defaults.fps,
    quality: input.quality === 'balanced' ? 'balanced' : defaults.quality,
    sourceId: typeof input.sourceId === 'string' ? input.sourceId : '',
    displayId: String(input.displayId || ''),
    audioSource: validAudioSources.includes(input.audioSource) ? input.audioSource : defaults.audioSource,
    micDeviceId: typeof input.micDeviceId === 'string' ? input.micDeviceId : defaults.micDeviceId,
    micGain: Math.max(0, Math.min(150, Number.isFinite(Number(input.micGain)) ? Number(input.micGain) : defaults.micGain)),
    captureCursor: booleanPreference(input.captureCursor, defaults.captureCursor),
    countdown: validCountdowns.includes(Number(input.countdown)) ? Number(input.countdown) : defaults.countdown,
    showTimer: booleanPreference(input.showTimer, defaults.showTimer),
    fadeDuringRecording: booleanPreference(input.fadeDuringRecording, defaults.fadeDuringRecording),
    fadeWhenInactive: booleanPreference(input.fadeWhenInactive, defaults.fadeWhenInactive),
    notifications: booleanPreference(input.notifications, defaults.notifications),
    globalShortcut: booleanPreference(input.globalShortcut, defaults.globalShortcut),
    launchAtStartup: booleanPreference(input.launchAtStartup, defaults.launchAtStartup),
  };
}

function safeWindowPosition(savedPosition) {
  const primary = screen.getPrimaryDisplay().workArea;
  const fallback = {
    x: primary.x + primary.width - IDLE_SIZE - 24,
    y: primary.y + primary.height - IDLE_SIZE - 24,
  };
  if (!savedPosition || !Number.isFinite(savedPosition.x) || !Number.isFinite(savedPosition.y)) return fallback;
  const visible = screen.getAllDisplays().some((display) => {
    const area = display.workArea;
    return savedPosition.x < area.x + area.width - 40
      && savedPosition.x + IDLE_SIZE > area.x + 40
      && savedPosition.y < area.y + area.height - 40
      && savedPosition.y + IDLE_SIZE > area.y + 40;
  });
  return visible ? savedPosition : fallback;
}

function saveWindowPosition() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const bounds = mainWindow.getBounds();
  const x = bounds.x;
  const y = bounds.y;
  store.set('windowPosition', { x, y });
}

function applyWindowOpacity() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const preferences = validatePreferences(store.get('preferences'));
  let opacity = 1;
  if (rendererSuccess) opacity = 1;
  else if (!settingsOpen && rendererRecording && preferences.fadeDuringRecording) opacity = windowHovered ? 0.94 : 0.36;
  else if (!settingsOpen && !windowFocused && preferences.fadeWhenInactive) opacity = windowHovered ? 0.96 : 0.56;
  mainWindow.setOpacity(opacity);
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.show();
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.focus();
}

function triggerRecordToggle() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  // `getDisplayMedia` exige une activation utilisateur. Le raccourci natif est
  // donc relayé comme un événement souris natif au centre du bouton.
  mainWindow.webContents.sendInputEvent({ type: 'mouseDown', x: 36, y: 36, button: 'left', clickCount: 1 });
  mainWindow.webContents.sendInputEvent({ type: 'mouseUp', x: 36, y: 36, button: 'left', clickCount: 1 });
}

function configureGlobalShortcut(preferences = validatePreferences(store.get('preferences'))) {
  for (const shortcut of RECORD_SHORTCUTS) globalShortcut.unregister(shortcut);
  shortcutRegistered = false;
  if (preferences.globalShortcut) {
    for (const shortcut of RECORD_SHORTCUTS) {
      try {
        const registered = globalShortcut.register(shortcut, triggerRecordToggle);
        shortcutRegistered = shortcutRegistered || registered || globalShortcut.isRegistered(shortcut);
      } catch { /* disposition de clavier non compatible avec cette variante */ }
    }
  }
  if (!app.isPackaged) console.log(`[ScreenWatcher] Ctrl+* ${shortcutRegistered ? 'enregistré' : 'indisponible'}`);
  return shortcutRegistered;
}

function clampBounds(bounds) {
  const display = screen.getDisplayMatching(bounds);
  const area = display.workArea;
  const width = Math.min(bounds.width, area.width);
  const height = Math.min(bounds.height, area.height);
  return {
    x: Math.max(area.x, Math.min(area.x + area.width - width, bounds.x)),
    y: Math.max(area.y, Math.min(area.y + area.height - height, bounds.y)),
    width,
    height,
  };
}

function setWidgetMode(mode) {
  widgetMode = mode === 'active' ? 'active' : 'idle';
  if (!mainWindow || mainWindow.isDestroyed() || windowExpanded) return;
  const bounds = mainWindow.getBounds();
  const width = widgetMode === 'idle' ? IDLE_SIZE : COMPACT_WIDTH;
  const height = widgetMode === 'idle' ? IDLE_SIZE : COMPACT_HEIGHT;
  movingProgrammatically = true;
  mainWindow.setBounds(clampBounds({ ...bounds, width, height }));
  setTimeout(() => { movingProgrammatically = false; }, 250);
}

function applyLaunchAtStartup(enabled) {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({
    openAtLogin: Boolean(enabled),
    path: process.execPath,
  });
}

function createMainWindow() {
  const position = safeWindowPosition(store.get('windowPosition'));
  mainWindow = new BrowserWindow({
    x: position.x,
    y: position.y,
    width: IDLE_SIZE,
    height: IDLE_SIZE,
    minWidth: IDLE_SIZE,
    maxWidth: WINDOW_WIDTH,
    minHeight: IDLE_SIZE,
    maxHeight: EXPANDED_HEIGHT,
    frame: false,
    transparent: true,
    resizable: false,
    movable: true,
    alwaysOnTop: true,
    fullscreenable: false,
    maximizable: false,
    minimizable: false,
    skipTaskbar: true,
    hasShadow: true,
    roundedCorners: true,
    show: false,
    title: 'ScreenWatcher',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged,
    },
  });

  if (process.env.SCREENWATCHER_ALLOW_UI_CAPTURE !== '1') mainWindow.setContentProtection(true);
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', showMainWindow);
  mainWindow.on('focus', () => { windowFocused = true; applyWindowOpacity(); });
  mainWindow.on('blur', () => { windowFocused = false; applyWindowOpacity(); });
  mainWindow.on('moved', () => {
    if (!movingProgrammatically && !windowExpanded) saveWindowPosition();
  });
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
}

function rebuildTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Afficher ScreenWatcher', click: showMainWindow },
    { label: activeRecording ? 'Arrêter la capture' : 'Démarrer une capture (Ctrl+*)', click: triggerRecordToggle },
    { label: 'Ouvrir les captures', click: () => shell.openPath(store.get('outputDirectory')) },
    { type: 'separator' },
    { label: 'SeventhMoon 2026 / Arthur Lombard', enabled: false },
    {
      label: 'Quitter',
      click: () => {
        if (activeRecording) {
          showMainWindow();
          mainWindow.webContents.send('capture:status', { phase: 'warning', message: "Arrêtez d'abord l'enregistrement." });
          return;
        }
        isQuitting = true;
        app.quit();
      },
    },
  ]));
}

function createTray() {
  const iconPath = path.join(__dirname, '..', 'assets', 'icon.png');
  tray = new Tray(nativeImage.createFromPath(iconPath).resize({ width: 20, height: 20 }));
  tray.setToolTip('ScreenWatcher');
  tray.on('double-click', showMainWindow);
  rebuildTrayMenu();
}

async function captureSourcesForRenderer() {
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: 0, height: 0 },
    fetchWindowIcons: false,
  });
  const displays = screen.getAllDisplays();
  const primaryId = String(screen.getPrimaryDisplay().id);
  return sources
    .filter((source) => source.name !== 'ScreenWatcher')
    .map((source) => {
      const isScreen = source.id.startsWith('screen:');
      const display = displays.find((item) => String(item.id) === String(source.display_id));
      const primary = isScreen && String(source.display_id) === primaryId;
      const screenName = primary ? 'Écran principal' : source.name.replace(/^Screen\s*/i, 'Écran ');
      return {
        id: source.id,
        displayId: String(source.display_id || ''),
        type: isScreen ? 'screen' : 'window',
        name: isScreen && display ? `${screenName} · ${display.size.width}×${display.size.height}` : source.name,
        primary,
      };
    });
}

async function configureDisplayCapture() {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const trustedWindow = webContents && webContents === mainWindow?.webContents && details.isMainFrame !== false;
    const audioOnly = permission === 'media' && Array.isArray(details.mediaTypes) && details.mediaTypes.every((type) => type === 'audio');
    const display = permission === 'display-capture' && pendingDisplayCapture;
    callback(Boolean(trustedWindow && (audioOnly || display)));
  });
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    if (!request.frame || request.frame !== mainWindow?.webContents.mainFrame) return callback(null);
    const target = pendingDisplayCapture;
    pendingDisplayCapture = null;
    if (!target || !request.videoRequested) return callback(null);
    if (target.systemAudioOnly) {
      // getDisplayMedia requires video. Use this app's frame for the temporary track.
      return callback(request.audioRequested ? { video: request.frame, audio: 'loopback' } : null);
    }

    let source;
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } });
      source = chooseCaptureSource(sources, {
        ...target,
        primaryDisplayId: String(screen.getPrimaryDisplay().id),
      });
    } catch {
      return callback(null);
    }
    return callback(source ? { video: source, audio: request.audioRequested ? 'loopback' : undefined } : null);
  });
}

function showCaptureNotification(outputPath) {
  const preferences = validatePreferences(store.get('preferences'));
  if (!preferences.notifications || !Notification.isSupported()) return;
  const notification = new Notification({
    title: 'Capture prête',
    body: path.basename(outputPath),
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    silent: true,
  });
  notification.on('click', () => shell.showItemInFolder(outputPath));
  notification.show();
}

function registerIpcHandlers() {
  ipcMain.on('app:drag-widget', (event, request = {}) => {
    if (event.sender !== mainWindow?.webContents || mainWindow.isDestroyed()) return;
    const { action, point } = request;
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    if (action === 'start') {
      widgetDrag = { origin: point, bounds: mainWindow.getBounds() };
      return;
    }
    if (!widgetDrag || !['move', 'end'].includes(action)) return;
    const bounds = clampBounds({
      ...widgetDrag.bounds,
      x: Math.round(widgetDrag.bounds.x + point.x - widgetDrag.origin.x),
      y: Math.round(widgetDrag.bounds.y + point.y - widgetDrag.origin.y),
    });
    movingProgrammatically = true;
    mainWindow.setBounds(bounds);
    if (action === 'end') {
      widgetDrag = null;
      if (windowExpanded) compactPositionBeforeExpand = { ...bounds };
      saveWindowPosition();
      movingProgrammatically = false;
    }
  });
  ipcMain.handle('app:get-info', async () => ({
    version: app.getVersion(),
    outputDirectory: store.get('outputDirectory'),
    preferences: validatePreferences(store.get('preferences')),
    sources: await captureSourcesForRenderer().catch(() => []),
    shortcut: 'Ctrl+*',
    shortcutRegistered,
    packaged: app.isPackaged,
  }));

  ipcMain.handle('app:get-capture-sources', captureSourcesForRenderer);

  ipcMain.handle('app:resize', (_event, request = {}) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const expanded = Boolean(request.expanded);
    windowExpanded = expanded;
    const bounds = mainWindow.getBounds();
    const workArea = screen.getDisplayMatching(bounds).workArea;
    const preferredHeight = Math.max(320, Math.min(EXPANDED_HEIGHT, Number(request.preferredHeight) || 520));
    const height = expanded ? Math.min(preferredHeight, workArea.height - 12) : (widgetMode === 'idle' ? IDLE_SIZE : COMPACT_HEIGHT);
    const width = expanded ? WINDOW_WIDTH : (widgetMode === 'idle' ? IDLE_SIZE : COMPACT_WIDTH);
    let y = bounds.y;
    if (expanded) {
      if (!compactPositionBeforeExpand) compactPositionBeforeExpand = { ...bounds };
      y = Math.min(bounds.y, workArea.y + workArea.height - height - 6);
    } else if (compactPositionBeforeExpand) {
      y = compactPositionBeforeExpand.y;
    }
    movingProgrammatically = true;
    mainWindow.setBounds(clampBounds({
      x: expanded ? bounds.x : (compactPositionBeforeExpand?.x ?? bounds.x),
      y,
      width,
      height,
    }));
    if (!expanded) compactPositionBeforeExpand = null;
    setTimeout(() => { movingProgrammatically = false; }, 250);
  });

  ipcMain.handle('app:set-presentation', (_event, state = {}) => {
    rendererRecording = Boolean(state.recording);
    rendererSuccess = Boolean(state.success);
    windowHovered = Boolean(state.hovered);
    settingsOpen = Boolean(state.settingsOpen);
    applyWindowOpacity();
  });

  ipcMain.handle('app:set-widget-mode', (_event, mode) => setWidgetMode(mode));

  ipcMain.handle('app:save-preferences', (_event, preferences) => {
    const validated = validatePreferences(preferences);
    store.set('preferences', validated);
    configureGlobalShortcut(validated);
    applyLaunchAtStartup(validated.launchAtStartup);
    applyWindowOpacity();
    return { ...validated, shortcutRegistered };
  });

  ipcMain.handle('app:choose-output', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choisir le dossier des captures',
      defaultPath: store.get('outputDirectory'),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return store.get('outputDirectory');
    const directory = path.resolve(result.filePaths[0]);
    await fs.promises.mkdir(directory, { recursive: true });
    store.set('outputDirectory', directory);
    return directory;
  });

  ipcMain.handle('app:open-output', async () => {
    await fs.promises.mkdir(store.get('outputDirectory'), { recursive: true });
    return shell.openPath(store.get('outputDirectory'));
  });

  ipcMain.handle('app:reveal-file', (_event, filePath) => {
    if (typeof filePath === 'string' && path.isAbsolute(filePath)) shell.showItemInFolder(filePath);
  });

  ipcMain.handle('app:quit', () => {
    if (activeRecording) throw new Error("Arrêtez l'enregistrement avant de quitter.");
    isQuitting = true;
    app.quit();
  });

  ipcMain.handle('capture:set-target', (event, target) => {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
      throw new Error('Demande de capture non autorisée.');
    }
    pendingDisplayCapture = {
      systemAudioOnly: target?.systemAudioOnly === true,
      sourceId: String(target?.sourceId || ''),
      displayId: String(target?.displayId || ''),
    };
  });

  ipcMain.handle('capture:start', async (_event, meta) => {
    if (activeRecording) throw new Error('Un enregistrement est déjà actif.');
    const validated = validatePreferences(meta);
    const recording = new RecordingSession({
      ffmpegPath: resolveFfmpegPath(app.isPackaged),
      tempDirectory: path.join(app.getPath('temp'), 'ScreenWatcher'),
      outputDirectory: store.get('outputDirectory'),
      gpuInfo,
      onStatus: (status) => mainWindow?.webContents.send('capture:status', status),
    });
    await recording.start({
      ...validated,
      sampleRate: Number(meta.sampleRate) || 48000,
      channels: Number(meta.channels) || 2,
    });
    activeRecording = recording;
    rebuildTrayMenu();
    return { started: true };
  });

  ipcMain.handle('capture:write', async (_event, chunk) => {
    if (!activeRecording) throw new Error('Aucun enregistrement actif.');
    await activeRecording.write(chunk);
  });

  ipcMain.handle('capture:stop', async () => {
    if (!activeRecording) throw new Error('Aucun enregistrement actif.');
    const recording = activeRecording;
    try {
      const result = await recording.finalize();
      showCaptureNotification(result.outputPath);
      return result;
    } finally {
      if (activeRecording === recording) activeRecording = null;
      rebuildTrayMenu();
    }
  });

  ipcMain.handle('capture:abort', async () => {
    pendingDisplayCapture = null;
    if (!activeRecording) return;
    const recording = activeRecording;
    activeRecording = null;
    await recording.abort();
    rebuildTrayMenu();
  });
}

if (gotLock) {
  app.on('second-instance', showMainWindow);
  app.whenReady().then(async () => {
    app.setAppUserModelId('fr.screenwatcher.app');
    store = new StateStore(path.join(app.getPath('userData'), 'settings.json'), {
      outputDirectory: defaultOutputDirectory(),
      preferences: { ...DEFAULT_PREFERENCES },
    });
    const preferences = validatePreferences(store.get('preferences'));
    store.set('preferences', preferences);
    gpuInfo = await app.getGPUInfo('basic').catch(() => ({}));
    await fs.promises.mkdir(store.get('outputDirectory'), { recursive: true });
    applyLaunchAtStartup(preferences.launchAtStartup);
    await configureDisplayCapture();
    registerIpcHandlers();
    createMainWindow();
    createTray();
    configureGlobalShortcut(preferences);
  });
}

app.on('window-all-closed', () => {});
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('before-quit', async () => {
  isQuitting = true;
  if (activeRecording) {
    const recording = activeRecording;
    activeRecording = null;
    await recording.abort().catch(() => {});
  }
});
