'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { RecordingSession, timestamp, uniqueOutputPath } = require('../src/lib/recording-session');
const { StateStore } = require('../src/lib/state-store');

test('génère des noms de fichiers lisibles et sans écrasement', async (context) => {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'screenwatcher-test-'));
  context.after(() => fs.promises.rm(directory, { recursive: true, force: true }));
  const date = new Date(2026, 6, 20, 9, 8, 7);
  assert.equal(timestamp(date), '2026-07-20_09-08-07');
  const first = await uniqueOutputPath(directory, 'mp4', date);
  await fs.promises.writeFile(first, 'occupied');
  const second = await uniqueOutputPath(directory, 'mp4', date);
  assert.match(second, /_2\.mp4$/);
});

test('écrit les morceaux au fil de l’eau puis nettoie une capture annulée', async (context) => {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'screenwatcher-test-'));
  context.after(() => fs.promises.rm(directory, { recursive: true, force: true }));
  const session = new RecordingSession({
    ffmpegPath: 'ffmpeg',
    tempDirectory: path.join(directory, 'temp'),
    outputDirectory: path.join(directory, 'output'),
  });
  await session.start({ kind: 'wav' });
  const tempPath = session.tempPath;
  await session.write(new Uint8Array([1, 2, 3, 4]));
  await session.abort();
  assert.equal(fs.existsSync(tempPath), false);
});

test('persiste les préférences dans un fichier JSON', async (context) => {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'screenwatcher-test-'));
  context.after(() => fs.promises.rm(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, 'settings.json');
  const first = new StateStore(filePath, { fps: 30 });
  first.set('fps', 60);
  const second = new StateStore(filePath, { fps: 30 });
  assert.equal(second.get('fps'), 60);
});
