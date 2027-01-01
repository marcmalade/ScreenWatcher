'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const { resolutions } = require('../renderer/capture-options');
const encoderSelections = new Map();

const VIDEO_FORMATS = Object.freeze({
  mp4_h264: { extension: 'mp4', codec: 'h264', label: 'H.264' },
  mp4_hevc: { extension: 'mp4', codec: 'hevc', label: 'HEVC' },
  mkv_h264: { extension: 'mkv', codec: 'h264', label: 'H.264' },
  webm_vp9: { extension: 'webm', codec: 'copy', label: 'VP9' },
});

function resolveFfmpegPath(isPackaged = false) {
  const bundledPath = require('ffmpeg-static');
  if (!bundledPath) return 'ffmpeg';
  return isPackaged ? bundledPath.replace('app.asar', 'app.asar.unpacked') : bundledPath;
}

function videoFormatInfo(videoFormat = 'mp4_h264') {
  return VIDEO_FORMATS[videoFormat] || VIDEO_FORMATS.mp4_h264;
}

function encoderCandidates(gpuInfo = {}, codec = 'h264') {
  const devices = Array.isArray(gpuInfo.gpuDevice) ? gpuInfo.gpuDevice : [];
  const vendorIds = devices.map((device) => {
    const value = device.vendorId;
    return typeof value === 'number' ? value.toString(16) : String(value || '').toLowerCase().replace(/^0x/, '');
  });
  const prefix = codec === 'hevc' ? 'hevc' : 'h264';
  const candidates = [];

  if (vendorIds.some((id) => id.includes('1002'))) candidates.push(`${prefix}_amf`);
  if (vendorIds.some((id) => id.includes('10de'))) candidates.push(`${prefix}_nvenc`);
  if (vendorIds.some((id) => id.includes('8086'))) candidates.push(`${prefix}_qsv`);

  candidates.push(`${prefix}_mf`, codec === 'hevc' ? 'libx265' : 'libx264');
  return [...new Set(candidates)];
}

function softwareEncoder(codec) {
  return codec === 'hevc' ? 'libx265' : 'libx264';
}

function encoderArguments(encoder, quality = 'high') {
  const isHigh = quality === 'high';
  if (encoder.endsWith('_amf')) {
    return ['-c:v', encoder, '-usage', 'transcoding', '-quality', 'quality', '-rc', 'cqp', '-qp_i', isHigh ? '18' : '21', '-qp_p', isHigh ? '20' : '23'];
  }
  if (encoder.endsWith('_nvenc')) {
    return ['-c:v', encoder, '-preset', 'p4', '-tune', 'hq', '-rc', 'vbr', '-cq', isHigh ? '18' : '21', '-b:v', '0'];
  }
  if (encoder.endsWith('_qsv')) {
    return ['-c:v', encoder, '-preset', 'medium', '-global_quality', isHigh ? '19' : '22'];
  }
  if (encoder.endsWith('_mf')) {
    return ['-c:v', encoder, '-quality', '90'];
  }
  if (encoder === 'libx265') {
    return ['-c:v', encoder, '-preset', 'fast', '-crf', isHigh ? '20' : '24', '-x265-params', 'log-level=error'];
  }
  return ['-c:v', 'libx264', '-preset', 'fast', '-crf', isHigh ? '17' : '20'];
}

function scaleFilter(resolution) {
  const limit = resolutions[resolution];
  if (!limit) return null;
  const [longEdge, shortEdge] = limit;
  return `scale=w='min(iw,if(gte(iw,ih),${longEdge},${shortEdge}))':h='min(ih,if(gte(iw,ih),${shortEdge},${longEdge}))':force_original_aspect_ratio=decrease:force_divisible_by=2`;
}

function buildVideoArguments({
  inputPath,
  outputPath,
  videoFormat = 'mp4_h264',
  resolution = 'auto',
  fps = 30,
  quality = 'high',
  encoder = 'libx264',
}) {
  const format = videoFormatInfo(videoFormat);
  const args = ['-y', '-hide_banner', '-i', inputPath, '-map', '0:v:0', '-map', '0:a:0?'];

  if (format.codec === 'copy') {
    args.push(
      '-c:v', 'copy',
      '-c:a', 'copy',
      '-metadata', 'comment=Captured with ScreenWatcher',
      outputPath,
    );
    return args;
  }

  const filter = scaleFilter(resolution);
  if (filter) args.push('-vf', filter);
  args.push(
    ...encoderArguments(encoder, quality),
    '-r', String(fps),
    '-fps_mode', 'cfr',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '256k',
    '-ar', '48000',
    '-ac', '2',
  );
  if (format.codec === 'hevc' && format.extension === 'mp4') args.push('-tag:v', 'hvc1');
  if (format.extension === 'mp4') args.push('-movflags', '+faststart');
  args.push('-metadata', 'comment=Captured with ScreenWatcher', outputPath);
  return args;
}

function buildAudioArguments({ inputPath, outputPath, kind, sampleRate = 48000, channels = 2 }) {
  const args = [
    '-y', '-hide_banner',
    '-f', 's16le',
    '-ar', String(sampleRate),
    '-ac', String(channels),
    '-i', inputPath,
  ];

  if (kind === 'wav') args.push('-c:a', 'pcm_s16le');
  else args.push('-c:a', 'libmp3lame', '-b:a', '320k');
  args.push('-metadata', 'comment=Captured with ScreenWatcher', outputPath);
  return args;
}

function runFfmpeg(ffmpegPath, args, onProgress) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, ['-nostdin', '-progress', 'pipe:1', '-nostats', ...args], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    let stdoutRemainder = '';

    child.stdout.on('data', (chunk) => {
      stdoutRemainder += chunk.toString();
      const lines = stdoutRemainder.split(/\r?\n/);
      stdoutRemainder = lines.pop() || '';
      for (const line of lines) {
        const [key, value] = line.split('=', 2);
        if (key === 'out_time' && onProgress) onProgress(value);
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-12000);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ code, stderr });
      else reject(new Error(`FFmpeg s'est arrêté avec le code ${code}.\n${stderr}`));
    });
  });
}

async function probeEncoder(ffmpegPath, encoder, codec = 'h264') {
  if (encoder === softwareEncoder(codec)) return true;
  const probeOutput = process.platform === 'win32' ? 'NUL' : '/dev/null';
  const muxer = codec === 'hevc' ? 'hevc' : 'h264';
  const args = [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=c=black:s=128x128:r=1',
    '-frames:v', '1',
    ...encoderArguments(encoder, 'balanced'),
    '-f', muxer, probeOutput,
  ];
  try {
    await runFfmpeg(ffmpegPath, args);
    return true;
  } catch {
    return false;
  }
}

async function selectEncoder(ffmpegPath, gpuInfo, codec = 'h264') {
  const candidates = encoderCandidates(gpuInfo, codec);
  const key = JSON.stringify([ffmpegPath, candidates]);
  if (!encoderSelections.has(key)) encoderSelections.set(key, (async () => {
    for (const encoder of candidates) {
      if (await probeEncoder(ffmpegPath, encoder, codec)) return encoder;
    }
    return softwareEncoder(codec);
  })());
  return encoderSelections.get(key);
}

async function transcodeVideo({ ffmpegPath, inputPath, outputPath, options, gpuInfo, onProgress }) {
  const format = videoFormatInfo(options.videoFormat);
  if (format.codec === 'copy') {
    await runFfmpeg(ffmpegPath, buildVideoArguments({ inputPath, outputPath, ...options }), onProgress);
    return 'copy';
  }

  const preferredEncoder = await selectEncoder(ffmpegPath, gpuInfo, format.codec);
  const fallbackEncoder = softwareEncoder(format.codec);
  const attempt = async (encoder) => {
    await runFfmpeg(ffmpegPath, buildVideoArguments({ inputPath, outputPath, ...options, encoder }), onProgress);
    return encoder;
  };

  try {
    return await attempt(preferredEncoder);
  } catch (error) {
    if (preferredEncoder === fallbackEncoder) throw error;
    encoderSelections.set(JSON.stringify([ffmpegPath, encoderCandidates(gpuInfo, format.codec)]), Promise.resolve(fallbackEncoder));
    await fs.promises.rm(outputPath, { force: true });
    return attempt(fallbackEncoder);
  }
}

async function transcodeAudio({ ffmpegPath, inputPath, outputPath, options, onProgress }) {
  await runFfmpeg(ffmpegPath, buildAudioArguments({ inputPath, outputPath, ...options }), onProgress);
}

module.exports = {
  VIDEO_FORMATS,
  buildAudioArguments,
  buildVideoArguments,
  encoderCandidates,
  resolveFfmpegPath,
  scaleFilter,
  selectEncoder,
  transcodeAudio,
  transcodeVideo,
  videoFormatInfo,
};
