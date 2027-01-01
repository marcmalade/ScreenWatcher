'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildAudioArguments,
  buildVideoArguments,
  encoderCandidates,
  scaleFilter,
  videoFormatInfo,
} = require('../src/lib/ffmpeg');

test('choisit en priorité l’encodeur correspondant au GPU', () => {
  assert.equal(encoderCandidates({ gpuDevice: [{ vendorId: 0x1002 }] })[0], 'h264_amf');
  assert.equal(encoderCandidates({ gpuDevice: [{ vendorId: '0x10de' }] })[0], 'h264_nvenc');
  assert.equal(encoderCandidates({ gpuDevice: [{ vendorId: 0x8086 }] })[0], 'h264_qsv');
  assert.deepEqual(encoderCandidates({}), ['h264_mf', 'libx264']);
  assert.equal(encoderCandidates({ gpuDevice: [{ vendorId: '0x10de' }] }, 'hevc')[0], 'hevc_nvenc');
});

test('prend en charge HEVC, MKV et WebM sans transcodage inutile', () => {
  const hevc = buildVideoArguments({
    inputPath: 'capture.webm', outputPath: 'capture.mp4', videoFormat: 'mp4_hevc', encoder: 'libx265', fps: 30,
  });
  const mkv = buildVideoArguments({
    inputPath: 'capture.webm', outputPath: 'capture.mkv', videoFormat: 'mkv_h264', encoder: 'libx264', fps: 30,
  });
  const webm = buildVideoArguments({
    inputPath: 'capture.webm', outputPath: 'capture-final.webm', videoFormat: 'webm_vp9', resolution: '1080', fps: 60,
  });
  assert.ok(hevc.includes('libx265'));
  assert.ok(hevc.includes('hvc1'));
  assert.equal(mkv.includes('+faststart'), false);
  assert.equal(webm[webm.indexOf('-c:v') + 1], 'copy');
  assert.equal(webm.includes('-vf'), false);
  assert.equal(videoFormatInfo('webm_vp9').extension, 'webm');
});

test('la résolution auto ne redimensionne pas et les limites n’agrandissent pas la source', () => {
  assert.equal(scaleFilter('auto'), null);
  assert.match(scaleFilter('1080'), /1920,1080/);
  assert.match(scaleFilter('2160'), /3840,2160/);
  for (const resolution of ['360', '480', '720', '900', '1080', '1440', '2160']) {
    assert.match(scaleFilter(resolution), /gte\(iw,ih\)/);
    assert.match(scaleFilter(resolution), /force_divisible_by=2/);
  }
});

test('l’export vidéo produit du H.264 yuv420p et conserve l’audio en AAC', () => {
  const args = buildVideoArguments({
    inputPath: 'capture.webm',
    outputPath: 'capture.mp4',
    resolution: '1080',
    encoder: 'libx264',
    quality: 'high',
    fps: 60,
  });
  assert.ok(args.includes('libx264'));
  assert.ok(args.includes('yuv420p'));
  assert.ok(args.includes('aac'));
  assert.ok(args.includes('+faststart'));
  assert.equal(args[args.indexOf('-r') + 1], '60');
  assert.equal(args[args.indexOf('-ac') + 1], '2');
  assert.equal(args.at(-1), 'capture.mp4');
});

test('les exports WAV et MP3 utilisent les codecs attendus', () => {
  const wav = buildAudioArguments({ inputPath: 'in.pcm', outputPath: 'out.wav', kind: 'wav' });
  const mp3 = buildAudioArguments({ inputPath: 'in.pcm', outputPath: 'out.mp3', kind: 'mp3' });
  assert.ok(wav.includes('pcm_s16le'));
  assert.ok(mp3.includes('libmp3lame'));
  assert.ok(mp3.includes('320k'));
});
