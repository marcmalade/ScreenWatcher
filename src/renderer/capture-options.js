'use strict';

// Shared by the sandboxed renderer and the export process.
(function expose(root) {
  const resolutions = Object.freeze({
    '360': [640, 360],
    '480': [854, 480],
    '720': [1280, 720],
    '900': [1600, 900],
    '1080': [1920, 1080],
    '1440': [2560, 1440],
    '2160': [3840, 2160],
  });
  function captureSize(resolution, width, height) {
    const limit = resolutions[resolution];
    if (!limit) return null;
    const [longEdge, shortEdge] = limit;
    const landscape = width >= height;
    const scale = Math.min(1, (landscape ? longEdge : shortEdge) / width, (landscape ? shortEdge : longEdge) / height);
    return { width: Math.max(2, Math.floor(width * scale / 2) * 2), height: Math.max(2, Math.floor(height * scale / 2) * 2) };
  }
  function chooseCaptureSource(sources, { sourceId = '', displayId = '', primaryDisplayId = '' } = {}) {
    const isScreen = (source) => source.id.startsWith('screen:');
    const displayOf = (source) => String(source.displayId ?? source.display_id ?? '');
    if (sourceId && !sourceId.startsWith('screen:')) {
      // A window never falls back to another window or to a whole screen.
      return sources.find((source) => source.id === sourceId);
    }
    const screens = sources.filter(isScreen);
    if (displayId) {
      // Electron can change source ids when screens are reenumerated.
      return screens.find((source) => source.id === sourceId && displayOf(source) === displayId)
        || screens.find((source) => displayOf(source) === displayId);
    }
    if (sourceId) return screens.find((source) => source.id === sourceId);
    return screens.find((source) => source.primary || (primaryDisplayId && displayOf(source) === primaryDisplayId))
      || screens[0];
  }

  const options = { resolutions, captureSize, chooseCaptureSource };
  if (typeof module !== 'undefined') module.exports = options;
  else root.captureOptions = options;
})(globalThis);
