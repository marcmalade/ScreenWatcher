'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { RecordingSession } = require('../src/lib/recording-session');
const { resolveFfmpegPath, buildVideoArguments } = require('../src/lib/ffmpeg');

const ffmpegPath = resolveFfmpegPath(false);

test('FFmpeg applique les limites en portrait et paysage sans agrandir une petite source', async (context) => {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'screenwatcher-scaling-'));
  context.after(() => fs.promises.rm(directory, { recursive: true, force: true }));
  for (const [sourceSize, resolution, expected] of [
    ['960x600', '360', [576, 360]],
    ['600x960', '480', [480, 768]],
    ['320x180', '1440', [320, 180]],
  ]) {
    const inputPath = path.join(directory, `${sourceSize}.webm`);
    const outputPath = path.join(directory, `${sourceSize}.mp4`);
    const source = spawnSync(ffmpegPath, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${sourceSize}:rate=1`, '-frames:v', '1', '-c:v', 'libvpx', inputPath], { windowsHide: true });
    assert.equal(source.status, 0, source.stderr.toString());
    const args = buildVideoArguments({ inputPath, outputPath, resolution });
    args.splice(args.length - 1, 0, '-frames:v', '1');
    const encoded = spawnSync(ffmpegPath, args, { windowsHide: true });
    assert.equal(encoded.status, 0, encoded.stderr.toString());
    const frame = spawnSync(ffmpegPath, ['-v', 'error', '-i', outputPath, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'], { windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
    assert.equal(frame.status, 0, frame.stderr.toString());
    assert.deepEqual([frame.stdout.readUInt32BE(16), frame.stdout.readUInt32BE(20)], expected);
  }
});

function makeSinePcm(durationSeconds = 0.35, sampleRate = 48000) {
  const frames = Math.floor(durationSeconds * sampleRate);
  const buffer = Buffer.alloc(frames * 2 * 2);
  for (let frame = 0; frame < frames; frame += 1) {
    const sample = Math.sin((frame / sampleRate) * Math.PI * 2 * 440) * 0.18;
    const value = Math.round(sample * 0x7fff);
    buffer.writeInt16LE(value, frame * 4);
    buffer.writeInt16LE(value, frame * 4 + 2);
  }
  return buffer;
}

test('FFmpeg exporte réellement le PCM en MP3 320 kb/s', async (context) => {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'screenwatcher-integration-'));
  context.after(() => fs.promises.rm(directory, { recursive: true, force: true }));
  const session = new RecordingSession({
    ffmpegPath,
    tempDirectory: path.join(directory, 'temp'),
    outputDirectory: path.join(directory, 'output'),
  });
  await session.start({ kind: 'mp3', sampleRate: 48000, channels: 2 });
  await session.write(makeSinePcm());
  const result = await session.finalize();
  const output = await fs.promises.readFile(result.outputPath);
  assert.ok(output.length > 5000);
  assert.ok(output.subarray(0, 3).equals(Buffer.from('ID3')) || output[0] === 0xff);
});

test('FFmpeg exporte le WAV PCM stéréo sans altérer les échantillons', async (context) => {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'screenwatcher-wav-'));
  context.after(() => fs.promises.rm(directory, { recursive: true, force: true }));
  const session = new RecordingSession({
    ffmpegPath,
    tempDirectory: path.join(directory, 'temp'),
    outputDirectory: path.join(directory, 'output'),
  });
  const pcm = makeSinePcm();
  await session.start({ kind: 'wav', sampleRate: 48000, channels: 2 });
  await session.write(pcm);
  const result = await session.finalize();
  assert.equal(path.extname(result.outputPath), '.wav');
  const decoded = spawnSync(ffmpegPath, ['-v', 'error', '-i', result.outputPath, '-f', 's16le', '-c:a', 'pcm_s16le', '-'], { windowsHide: true });
  assert.equal(decoded.status, 0, decoded.stderr.toString());
  assert.deepEqual(decoded.stdout, pcm);
});

test('FFmpeg transforme une capture WebM en MP4 H.264 lisible', async (context) => {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'screenwatcher-integration-'));
  context.after(() => fs.promises.rm(directory, { recursive: true, force: true }));
  const sourcePath = path.join(directory, 'source.webm');
  const generated = spawnSync(ffmpegPath, [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000',
    '-t', '0.5', '-c:v', 'libvpx-vp9', '-c:a', 'libopus',
    sourcePath,
  ], { windowsHide: true, encoding: 'utf8' });
  assert.equal(generated.status, 0, generated.stderr);

  const session = new RecordingSession({
    ffmpegPath,
    tempDirectory: path.join(directory, 'temp'),
    outputDirectory: path.join(directory, 'output'),
  });
  await session.start({ kind: 'video', resolution: 'auto', fps: 30, quality: 'high' });
  await session.write(await fs.promises.readFile(sourcePath));
  const result = await session.finalize();
  const output = await fs.promises.readFile(result.outputPath);
  assert.ok(output.length > 10000);
  assert.equal(output.subarray(4, 8).toString('ascii'), 'ftyp');

  const decoded = spawnSync(ffmpegPath, ['-v', 'error', '-i', result.outputPath, '-f', 'null', '-'], {
    windowsHide: true,
    encoding: 'utf8',
  });
  assert.equal(decoded.status, 0, decoded.stderr);
});

test('FFmpeg produit des sorties HEVC, MKV H.264 et WebM lisibles', async (context) => {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'screenwatcher-formats-'));
  context.after(() => fs.promises.rm(directory, { recursive: true, force: true }));
  const sourcePath = path.join(directory, 'source.webm');
  const generated = spawnSync(ffmpegPath, [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=256x144:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', '0.35', '-c:v', 'libvpx-vp9', '-c:a', 'libopus', sourcePath,
  ], { windowsHide: true, encoding: 'utf8' });
  assert.equal(generated.status, 0, generated.stderr);
  const sourceBuffer = await fs.promises.readFile(sourcePath);

  for (const [videoFormat, extension] of [['mp4_hevc', 'mp4'], ['mkv_h264', 'mkv'], ['webm_vp9', 'webm']]) {
    const session = new RecordingSession({
      ffmpegPath,
      tempDirectory: path.join(directory, `temp-${extension}`),
      outputDirectory: path.join(directory, `output-${extension}`),
    });
    await session.start({ kind: 'video', videoFormat, resolution: 'auto', fps: 30, quality: 'balanced' });
    await session.write(sourceBuffer);
    const result = await session.finalize();
    assert.equal(path.extname(result.outputPath), `.${extension}`);
    assert.ok((await fs.promises.stat(result.outputPath)).size > 5000);
    const decoded = spawnSync(ffmpegPath, ['-v', 'error', '-i', result.outputPath, '-f', 'null', '-'], { windowsHide: true, encoding: 'utf8' });
    assert.equal(decoded.status, 0, decoded.stderr);
  }
});
