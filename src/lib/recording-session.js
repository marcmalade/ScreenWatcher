'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { transcodeAudio, transcodeVideo, videoFormatInfo } = require('./ffmpeg');

function timestamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return [
    date.getFullYear(), '-', pad(date.getMonth() + 1), '-', pad(date.getDate()),
    '_', pad(date.getHours()), '-', pad(date.getMinutes()), '-', pad(date.getSeconds()),
  ].join('');
}

async function uniqueOutputPath(directory, extension, date = new Date()) {
  const base = `ScreenWatcher_${timestamp(date)}`;
  let candidate = path.join(directory, `${base}.${extension}`);
  let counter = 2;
  while (true) {
    try {
      await fs.promises.access(candidate);
      candidate = path.join(directory, `${base}_${counter}.${extension}`);
      counter += 1;
    } catch {
      return candidate;
    }
  }
}

class RecordingSession {
  constructor({ ffmpegPath, tempDirectory, outputDirectory, gpuInfo = {}, onStatus = () => {} }) {
    this.ffmpegPath = ffmpegPath;
    this.tempDirectory = tempDirectory;
    this.outputDirectory = outputDirectory;
    this.gpuInfo = gpuInfo;
    this.onStatus = onStatus;
    this.stream = null;
    this.meta = null;
    this.tempPath = null;
  }

  async start(meta) {
    if (this.stream) throw new Error('Un enregistrement est déjà actif.');
    if (!['video', 'wav', 'mp3'].includes(meta.kind)) throw new Error('Format de capture inconnu.');

    await fs.promises.mkdir(this.tempDirectory, { recursive: true });
    await fs.promises.mkdir(this.outputDirectory, { recursive: true });
    this.meta = { ...meta };
    const extension = meta.kind === 'video' ? 'webm' : 'pcm';
    this.tempPath = path.join(this.tempDirectory, `${randomUUID()}.${extension}`);
    this.stream = fs.createWriteStream(this.tempPath, { flags: 'wx' });
    await new Promise((resolve, reject) => {
      this.stream.once('open', resolve);
      this.stream.once('error', reject);
    });
    return { started: true };
  }

  write(chunk) {
    if (!this.stream) return Promise.reject(new Error('Aucun enregistrement actif.'));
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    return new Promise((resolve, reject) => {
      this.stream.write(buffer, (error) => (error ? reject(error) : resolve()));
    });
  }

  async closeInput() {
    if (!this.stream) throw new Error('Aucun enregistrement actif.');
    const stream = this.stream;
    this.stream = null;
    await new Promise((resolve, reject) => {
      stream.once('error', reject);
      stream.end(resolve);
    });
  }

  async finalize() {
    await this.closeInput();
    const extension = this.meta.kind === 'video' ? videoFormatInfo(this.meta.videoFormat).extension : this.meta.kind;
    const outputPath = await uniqueOutputPath(this.outputDirectory, extension);
    const progress = (time) => this.onStatus({ phase: 'encoding', time });

    this.onStatus({ phase: 'encoding', time: '00:00:00' });
    try {
      if (this.meta.kind === 'video') {
        const encoder = await transcodeVideo({
          ffmpegPath: this.ffmpegPath,
          inputPath: this.tempPath,
          outputPath,
          options: {
            resolution: this.meta.resolution,
            fps: this.meta.fps,
            quality: this.meta.quality,
            videoFormat: this.meta.videoFormat,
          },
          gpuInfo: this.gpuInfo,
          onProgress: progress,
        });
        this.onStatus({ phase: 'done', outputPath, encoder });
      } else {
        await transcodeAudio({
          ffmpegPath: this.ffmpegPath,
          inputPath: this.tempPath,
          outputPath,
          options: {
            kind: this.meta.kind,
            sampleRate: this.meta.sampleRate,
            channels: this.meta.channels,
          },
          onProgress: progress,
        });
        this.onStatus({ phase: 'done', outputPath });
      }
      await fs.promises.rm(this.tempPath, { force: true });
      this.reset();
      return { outputPath };
    } catch (error) {
      const recoveryPath = this.tempPath;
      this.reset();
      error.recoveryPath = recoveryPath;
      throw error;
    }
  }

  async abort() {
    if (this.stream) {
      const stream = this.stream;
      this.stream = null;
      await new Promise((resolve) => stream.end(resolve));
    }
    if (this.tempPath) await fs.promises.rm(this.tempPath, { force: true });
    this.reset();
  }

  reset() {
    this.stream = null;
    this.meta = null;
    this.tempPath = null;
  }
}

module.exports = { RecordingSession, timestamp, uniqueOutputPath };
