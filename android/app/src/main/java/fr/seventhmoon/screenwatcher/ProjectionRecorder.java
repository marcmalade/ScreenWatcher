package fr.seventhmoon.screenwatcher;

import android.content.Context;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.media.MediaRecorder;
import android.media.projection.MediaProjection;
import android.util.DisplayMetrics;
import android.view.Surface;
import android.view.WindowManager;

import java.io.File;
import java.nio.ByteBuffer;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicReference;

final class ProjectionRecorder implements CaptureEngine {
    private static final int SAMPLE_RATE = 48_000;
    private final Context context;
    private final MediaProjection projection;
    private final String mode;
    private final String audioSource;
    private final String quality;
    private final int fps;
    private final boolean hasVideo;
    private final boolean hasAudio;
    private final File output;
    private final AtomicReference<Exception> failure = new AtomicReference<>();

    private MediaCodec videoCodec;
    private MediaCodec audioCodec;
    private Surface inputSurface;
    private AudioRecord audioRecord;
    private VirtualDisplay virtualDisplay;
    private MuxerCoordinator muxer;
    private Thread videoDrainThread;
    private Thread audioDrainThread;
    private Thread audioInputThread;
    private volatile boolean running;

    ProjectionRecorder(Context context, MediaProjection projection, String mode, String audioSource,
                       String quality, int fps) {
        this.context = context;
        this.projection = projection;
        this.mode = "video".equals(mode) ? "video" : "m4a";
        this.audioSource = audioSource;
        this.quality = quality;
        this.fps = fps == 60 ? 60 : 30;
        hasVideo = "video".equals(this.mode);
        hasAudio = !"none".equals(audioSource);
        String stamp = new SimpleDateFormat("yyyy-MM-dd_HH-mm-ss", Locale.FRANCE).format(new Date());
        output = new File(context.getCacheDir(), "ScreenWatcher_" + stamp + (hasVideo ? ".mp4" : ".m4a"));
    }

    @Override
    public void start() throws Exception {
        if (!hasVideo && !hasAudio) throw new IllegalArgumentException("Sélectionnez un flux audio.");
        muxer = new MuxerCoordinator(output, hasVideo, hasAudio);
        int density = context.getResources().getDisplayMetrics().densityDpi;
        int[] size = captureSize();
        if (hasVideo) prepareVideo(size[0], size[1], density);
        if (hasAudio) prepareAudio();
        running = true;
        if (videoCodec != null) {
            videoCodec.start();
            virtualDisplay = projection.createVirtualDisplay("ScreenWatcher", size[0], size[1], density,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, inputSurface, null, null);
            videoDrainThread = new Thread(() -> drain(videoCodec, true), "ScreenWatcher-Video");
            videoDrainThread.start();
        }
        if (audioCodec != null) {
            audioCodec.start();
            audioRecord.startRecording();
            audioDrainThread = new Thread(() -> drain(audioCodec, false), "ScreenWatcher-AudioOut");
            audioInputThread = new Thread(this::feedAudio, "ScreenWatcher-AudioIn");
            audioDrainThread.start();
            audioInputThread.start();
        }
    }

    private int[] captureSize() {
        DisplayMetrics metrics = new DisplayMetrics();
        ((WindowManager) context.getSystemService(Context.WINDOW_SERVICE)).getDefaultDisplay().getRealMetrics(metrics);
        int width = metrics.widthPixels;
        int height = metrics.heightPixels;
        if ("1080".equals(quality) && Math.max(width, height) > 1920) {
            float scale = 1920f / Math.max(width, height);
            width = Math.round(width * scale);
            height = Math.round(height * scale);
        }
        width = Math.max(2, width & ~1);
        height = Math.max(2, height & ~1);
        return new int[] { width, height };
    }

    private void prepareVideo(int width, int height, int density) throws Exception {
        MediaFormat format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height);
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
        int bitrate = Math.max(4_000_000, Math.min(30_000_000, Math.round(width * height * fps * 0.12f)));
        format.setInteger(MediaFormat.KEY_BIT_RATE, bitrate);
        format.setInteger(MediaFormat.KEY_FRAME_RATE, fps);
        format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1);
        videoCodec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);
        videoCodec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
        inputSurface = videoCodec.createInputSurface();
    }

    private void prepareAudio() throws Exception {
        boolean mic = "mic".equals(audioSource);
        int channels = mic ? 1 : 2;
        int channelMask = mic ? AudioFormat.CHANNEL_IN_MONO : AudioFormat.CHANNEL_IN_STEREO;
        int minBuffer = AudioRecord.getMinBufferSize(SAMPLE_RATE, channelMask, AudioFormat.ENCODING_PCM_16BIT);
        AudioFormat pcm = new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(SAMPLE_RATE).setChannelMask(channelMask).build();
        AudioRecord.Builder input = new AudioRecord.Builder().setAudioFormat(pcm)
                .setBufferSizeInBytes(Math.max(minBuffer * 2, 32_768));
        if (mic) input.setAudioSource(MediaRecorder.AudioSource.MIC);
        else {
            AudioPlaybackCaptureConfiguration config = new AudioPlaybackCaptureConfiguration.Builder(projection)
                    .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                    .addMatchingUsage(AudioAttributes.USAGE_GAME)
                    .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN).build();
            input.setAudioPlaybackCaptureConfig(config);
        }
        audioRecord = input.build();
        if (audioRecord.getState() != AudioRecord.STATE_INITIALIZED) throw new IllegalStateException("Entrée audio indisponible.");
        MediaFormat aac = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, SAMPLE_RATE, channels);
        aac.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC);
        aac.setInteger(MediaFormat.KEY_BIT_RATE, channels == 2 ? 256_000 : 160_000);
        aac.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 32_768);
        audioCodec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC);
        audioCodec.configure(aac, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
    }

    private void feedAudio() {
        boolean eosQueued = false;
        try {
            while (!eosQueued) {
                int inputIndex = audioCodec.dequeueInputBuffer(20_000);
                if (inputIndex < 0) continue;
                ByteBuffer buffer = audioCodec.getInputBuffer(inputIndex);
                if (buffer == null) continue;
                buffer.clear();
                if (!running) {
                    audioCodec.queueInputBuffer(inputIndex, 0, 0, presentationTimeUs(), MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                    eosQueued = true;
                    continue;
                }
                int read = audioRecord.read(buffer, buffer.remaining(), AudioRecord.READ_BLOCKING);
                if (read > 0) audioCodec.queueInputBuffer(inputIndex, 0, read, presentationTimeUs(), 0);
                else if (read < 0 && running) throw new IllegalStateException("Lecture audio interrompue (" + read + ").");
                else audioCodec.queueInputBuffer(inputIndex, 0, 0, presentationTimeUs(), 0);
            }
        } catch (Exception error) {
            failure.compareAndSet(null, error);
            running = false;
        }
    }

    private void drain(MediaCodec codec, boolean video) {
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        try {
            boolean eos = false;
            while (!eos) {
                int outputIndex = codec.dequeueOutputBuffer(info, 20_000);
                if (outputIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    muxer.addTrack(video, codec.getOutputFormat());
                } else if (outputIndex >= 0) {
                    ByteBuffer data = codec.getOutputBuffer(outputIndex);
                    if (data != null && info.size > 0 && (info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0)
                        muxer.write(video, data, info);
                    eos = (info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
                    codec.releaseOutputBuffer(outputIndex, false);
                }
            }
        } catch (Exception error) {
            failure.compareAndSet(null, error);
            running = false;
        }
    }

    private long presentationTimeUs() { return System.nanoTime() / 1000L; }

    @Override
    public File stop() throws Exception {
        running = false;
        if (videoCodec != null) videoCodec.signalEndOfInputStream();
        if (audioRecord != null && audioRecord.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) audioRecord.stop();
        join(audioInputThread);
        join(videoDrainThread);
        join(audioDrainThread);
        if (virtualDisplay != null) virtualDisplay.release();
        if (inputSurface != null) inputSurface.release();
        if (audioRecord != null) audioRecord.release();
        if (videoCodec != null) { videoCodec.stop(); videoCodec.release(); }
        if (audioCodec != null) { audioCodec.stop(); audioCodec.release(); }
        projection.stop();
        muxer.close();
        Exception error = failure.get();
        if (error != null) throw error;
        return output;
    }

    private void join(Thread thread) throws InterruptedException {
        if (thread == null) return;
        thread.join(8000);
        if (thread.isAlive()) throw new IllegalStateException("Le moteur d’encodage ne répond plus.");
    }

    @Override public String mode() { return mode; }

    private static final class MuxerCoordinator {
        private final MediaMuxer muxer;
        private final boolean needsVideo;
        private final boolean needsAudio;
        private int videoTrack = -1;
        private int audioTrack = -1;
        private boolean started;

        MuxerCoordinator(File output, boolean needsVideo, boolean needsAudio) throws Exception {
            this.needsVideo = needsVideo;
            this.needsAudio = needsAudio;
            muxer = new MediaMuxer(output.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
        }

        synchronized void addTrack(boolean video, MediaFormat format) {
            if (video && videoTrack < 0) videoTrack = muxer.addTrack(format);
            if (!video && audioTrack < 0) audioTrack = muxer.addTrack(format);
            if (!started && (!needsVideo || videoTrack >= 0) && (!needsAudio || audioTrack >= 0)) {
                muxer.start();
                started = true;
                notifyAll();
            }
        }

        synchronized void write(boolean video, ByteBuffer data, MediaCodec.BufferInfo info) throws InterruptedException {
            long deadline = System.currentTimeMillis() + 5000;
            while (!started && System.currentTimeMillis() < deadline) wait(100);
            if (!started) throw new IllegalStateException("Les pistes audio/vidéo ne sont pas prêtes.");
            data.position(info.offset);
            data.limit(info.offset + info.size);
            muxer.writeSampleData(video ? videoTrack : audioTrack, data, info);
        }

        synchronized void close() {
            if (started) muxer.stop();
            muxer.release();
        }
    }
}
