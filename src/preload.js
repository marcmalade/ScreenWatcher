'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('screenWatcher', {
  getInfo: () => ipcRenderer.invoke('app:get-info'),
  getCaptureSources: () => ipcRenderer.invoke('app:get-capture-sources'),
  resize: (expanded, preferredHeight) => ipcRenderer.invoke('app:resize', { expanded: Boolean(expanded), preferredHeight }),
  setWidgetMode: (mode) => ipcRenderer.invoke('app:set-widget-mode', mode),
  setPresentation: (state) => ipcRenderer.invoke('app:set-presentation', state),
  dragWidget: (action, point) => ipcRenderer.send('app:drag-widget', { action, point }),
  savePreferences: (preferences) => ipcRenderer.invoke('app:save-preferences', preferences),
  chooseOutput: () => ipcRenderer.invoke('app:choose-output'),
  openOutput: () => ipcRenderer.invoke('app:open-output'),
  revealFile: (filePath) => ipcRenderer.invoke('app:reveal-file', filePath),
  quit: () => ipcRenderer.invoke('app:quit'),
  setCaptureTarget: (target) => ipcRenderer.invoke('capture:set-target', target),
  startRecording: (meta) => ipcRenderer.invoke('capture:start', meta),
  writeChunk: (chunk) => ipcRenderer.invoke('capture:write', chunk),
  stopRecording: () => ipcRenderer.invoke('capture:stop'),
  abortRecording: () => ipcRenderer.invoke('capture:abort'),
  onStatus: (callback) => {
    const handler = (_event, status) => callback(status);
    ipcRenderer.on('capture:status', handler);
    return () => ipcRenderer.removeListener('capture:status', handler);
  },
  onToggleRequest: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('capture:toggle-request', handler);
    return () => ipcRenderer.removeListener('capture:toggle-request', handler);
  },
});
