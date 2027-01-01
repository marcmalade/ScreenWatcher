'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createButtonGesture } = require('../src/renderer/button-gesture');
const { captureSize, resolutions } = require('../src/renderer/capture-options');

function harness() {
  const calls = [];
  let timer;
  const gesture = createButtonGesture({
    drag: (action, point) => calls.push([action, point]),
    menu: () => calls.push(['menu']),
    schedule: (callback) => { timer = callback; return 1; },
    cancel: () => { timer = undefined; },
  });
  const event = (x = 100, y = 100, pointerType = 'mouse', button = 2) => ({ screenX: x, screenY: y, pointerId: 1, pointerType, button });
  return { gesture, calls, event, hold: () => timer?.() };
}

test('un clic droit ouvre les réglages au relâchement', () => {
  const { gesture, calls, event } = harness();
  gesture.down(event()); gesture.up(event());
  assert.deepEqual(calls, [['menu']]);
  // A subsequent left click must still start a capture.
  gesture.down(event(100, 100, 'mouse', 0));
  assert.equal(gesture.consumeClick(), false);
});

test('un glissement droit déplace le bouton sans ouvrir le menu', () => {
  const { gesture, calls, event } = harness();
  gesture.down(event()); gesture.move(event(180, 160)); gesture.up(event(180, 160));
  assert.deepEqual(calls, [['start', { x: 100, y: 100 }], ['move', { x: 180, y: 160 }], ['end', { x: 180, y: 160 }]]);
});

test('un toucher bref reste un clic, un appui long glissé ne capture pas', () => {
  const { gesture, calls, event, hold } = harness();
  const touch = (x = 100, y = 100) => event(x, y, 'touch', 0);
  gesture.down(touch()); gesture.up(touch());
  assert.equal(gesture.consumeClick(), false);
  gesture.down(touch()); hold(); gesture.move(touch(150, 140)); gesture.up(touch(150, 140));
  assert.equal(gesture.consumeClick(), true);
  assert.deepEqual(calls.map(([action]) => action), ['start', 'move', 'end']);
});

test('un appui long immobile ouvre les réglages sans capture', () => {
  const { gesture, calls, event, hold } = harness();
  const touch = event(100, 100, 'touch', 0);
  gesture.down(touch); hold(); gesture.up(touch);
  assert.deepEqual(calls, [['menu']]);
  assert.equal(gesture.consumeClick(), true);
});

test('un mouvement tactile trop précoce et une annulation ne déclenchent rien', () => {
  const { gesture, calls, event, hold } = harness();
  gesture.down(event(100, 100, 'touch', 0));
  gesture.move(event(150, 150, 'touch', 0)); hold();
  gesture.up(event(150, 150, 'touch', 0));
  assert.deepEqual(calls, []);
  assert.equal(gesture.consumeClick(), true);
  gesture.down(event()); gesture.move(event(200, 200)); gesture.up(event(200, 200), true);
  assert.equal(calls.at(-1)[0], 'end');
  assert.equal(calls.some(([action]) => action === 'menu'), false);
});

test('toutes les résolutions préservent portrait, paysage et petites sources', () => {
  assert.equal(captureSize('auto', 1920, 1080), null);
  for (const resolution of Object.keys(resolutions)) {
    const [long, short] = resolutions[resolution];
    for (const [width, height] of [[5120, 2880], [2880, 5120], [2560, 1600], [1600, 2560], [320, 180]]) {
      const size = captureSize(resolution, width, height);
      assert.ok(size.width <= width && size.height <= height);
      assert.ok(Math.max(size.width, size.height) <= long);
      assert.ok(Math.min(size.width, size.height) <= short);
      assert.equal(size.width % 2 + size.height % 2, 0);
      assert.ok(Math.abs(size.width / size.height - width / height) < 0.02);
    }
  }
});
