'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const vm = require('node:vm');

const main = require.resolve('../src/main');
const load = createRequire(main);
const primary = { id: 'screen:0:0', display_id: '1' };
const secondary = { id: 'screen:2:0', display_id: '2' };
const editor = { id: 'window:42:0', display_id: '' };

async function setupCapture(sources) {
  const handlers = new Map();
  const frame = {};
  const webContents = { mainFrame: frame };
  const sender = { sender: webContents, senderFrame: frame };
  let displayHandler;
  let sourceRequests = 0;
  const electron = {
    app: { requestSingleInstanceLock: () => false, quit() {}, on() {} },
    desktopCapturer: { getSources: async () => {
      sourceRequests += 1;
      return sources;
    } },
    ipcMain: { on() {}, handle: (name, fn) => handlers.set(name, fn) },
    screen: { getPrimaryDisplay: () => ({ id: 1 }) },
    session: { defaultSession: {
      setPermissionRequestHandler() {},
      setDisplayMediaRequestHandler: (fn) => { displayHandler = fn; },
    } },
  };
  const ctx = vm.createContext({ require: (id) => id === 'electron' ? electron : load(id), webContents });
  vm.runInContext(fs.readFileSync(main, 'utf8'), ctx, { filename: main });
  await vm.runInContext('mainWindow = { webContents }; registerIpcHandlers(); configureDisplayCapture()', ctx);
  return {
    frame,
    setTarget: (target, event = sender) => handlers.get('capture:set-target')(event, target),
    request: (options) => new Promise((resolve) => displayHandler({
      frame, videoRequested: true, audioRequested: true, ...options,
    }, resolve)),
    get sourceRequests() { return sourceRequests; },
  };
}

async function requestCapture(sources, target, requestOptions) {
  const capture = await setupCapture(sources);
  capture.setTarget(target);
  return capture.request(requestOptions);
}

test('une fenêtre explicitement choisie ne retombe pas sur un écran ou une autre fenêtre', async () => {
  const disappeared = { sourceId: 'window:123:0', displayId: '' };
  assert.equal(await requestCapture([primary, editor], disappeared), null);
});

test('un écran débranché ne retombe pas sur l’écran principal', async () => {
  const disappeared = { sourceId: 'screen:3:0', displayId: '3' };
  assert.equal(await requestCapture([primary, editor], disappeared), null);
});

test('le même écran peut être retrouvé par son identifiant d’affichage stable', async () => {
  const renamed = { sourceId: 'screen:5:0', displayId: '2' };
  const result = await requestCapture([primary, secondary], renamed);
  assert.equal(result.video, secondary);
  assert.equal(result.audio, 'loopback');
});

test('respecte une fenêtre disponible et le choix automatique initial', async () => {
  assert.equal((await requestCapture([primary, editor], { sourceId: editor.id })).video, editor);
  assert.equal((await requestCapture([secondary, editor, primary], {})).video, primary);
  assert.equal(await requestCapture([editor], {}), null);
});

test('vidéo silencieuse · le gestionnaire n’accorde aucune piste de son système', async () => {
  const result = await requestCapture([primary, editor], { sourceId: editor.id }, { audioRequested: false });
  assert.equal(result.video, editor);
  assert.equal(result.audio, undefined);
});

test('audio système · le gestionnaire n’énumère aucune fenêtre ni aucun écran', async () => {
  const capture = await setupCapture([]);
  capture.setTarget({ systemAudioOnly: true, sourceId: 'window:123:0' });
  const result = await capture.request();
  assert.equal(result.audio, 'loopback');
  assert.equal(result.video, capture.frame);
  assert.equal(capture.sourceRequests, 0);
  assert.equal(await capture.request(), null);
});

test('seule la fenêtre principale peut préparer et demander une capture', async () => {
  const capture = await setupCapture([primary]);
  assert.throws(() => capture.setTarget({}, { sender: {}, senderFrame: {} }), /non autorisée/);
  capture.setTarget({});
  assert.equal(await capture.request({ frame: {} }), null);
  assert.equal(capture.sourceRequests, 0);
  assert.equal((await capture.request()).video, primary);
});
