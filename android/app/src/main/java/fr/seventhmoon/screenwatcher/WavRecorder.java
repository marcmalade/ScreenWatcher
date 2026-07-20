package fr.seventhmoon.screenwatcher;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.media.projection.MediaProjection;

import java.io.File;
import java.io.FileOutputStream;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicReference;

final class WavRecorder implements CaptureEngine {
    private static final int SAMPLE_RATE = 48_000;
    private final MediaProjection projection;
    private final String audioSource;
    private final File output;
    private final AtomicReference<Exception> failure = new AtomicReference<>();
    private AudioRecord audioRecord;
    private Thread writerThread;
    private volatile boolean running;
    private int channels;
    private long pcmBytes;

    WavRecorder(Context context, MediaProjection projection, String audioSource) {
        this.projection = projection;
        this.audioSource = "mic".equals(audioSource) ? "mic" : "system";
        String stamp = new SimpleDateFormat("yyyy-MM-dd_HH-mm-ss", Locale.FRANCE).format(new Date());
        output = new File(context.getCacheDir(), "ScreenWatcher_" + stamp + ".wav");
    }

    @Override
    public void start() throws Exception {
        channels = "mic".equals(audioSource) ? 1 : 2;
        int channelMask = channels == 1 ? AudioFormat.CHANNEL_IN_MONO : AudioFormat.CHANNEL_IN_STEREO;
        int minBuffer = AudioRecord.getMinBufferSize(SAMPLE_RATE, channelMask, AudioFormat.ENCODING_PCM_16BIT);
        AudioFormat format = new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(SAMPLE_RATE).setChannelMask(channelMask).build();
        AudioRecord.Builder builder = new AudioRecord.Builder().setAudioFormat(format)
                .setBufferSizeInBytes(Math.max(minBuffer * 2, 32_768));
        if ("mic".equals(audioSource)) builder.setAudioSource(MediaRecorder.AudioSource.MIC);
        else {
            AudioPlaybackCaptureConfiguration config = new AudioPlaybackCaptureConfiguration.Builder(projection)
                    .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                    .addMatchingUsage(AudioAttributes.USAGE_GAME)
                    .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                    .build();
            builder.setAudioPlaybackCaptureConfig(config);
        }
        audioRecord = builder.build();
        if (audioRecord.getState() != AudioRecord.STATE_INITIALIZED) throw new IllegalStateException("Entrée audio indisponible.");
        try (FileOutputStream stream = new FileOutputStream(output)) { stream.write(new byte[44]); }
        running = true;
        audioRecord.startRecording();
        writerThread = new Thread(this::writeAudio, "ScreenWatcher-WAV");
        writerThread.start();
    }

    private void writeAudio() {
        byte[] buffer = new byte[32_768];
        try (FileOutputStream stream = new FileOutputStream(output, true)) {
            while (running) {
                int read = audioRecord.read(buffer, 0, buffer.length, AudioRecord.READ_BLOCKING);
                if (read > 0) {
                    stream.write(buffer, 0, read);
                    pcmBytes += read;
                } else if (running && read < 0) throw new IllegalStateException("Lecture audio interrompue (" + read + ").");
            }
        } catch (Exception error) {
            failure.compareAndSet(null, error);
        }
    }

    @Override
    public File stop() throws Exception {
        running = false;
        if (audioRecord != null && audioRecord.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) audioRecord.stop();
        if (writerThread != null) writerThread.join(5000);
        if (audioRecord != null) audioRecord.release();
        projection.stop();
        writeHeader();
        Exception error = failure.get();
        if (error != null) throw error;
        return output;
    }

    private void writeHeader() throws Exception {
        int byteRate = SAMPLE_RATE * channels * 2;
        ByteBuffer header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
        header.put(new byte[] {'R','I','F','F'}).putInt((int) pcmBytes + 36);
        header.put(new byte[] {'W','A','V','E','f','m','t',' '}).putInt(16).putShort((short) 1);
        header.putShort((short) channels).putInt(SAMPLE_RATE).putInt(byteRate);
        header.putShort((short) (channels * 2)).putShort((short) 16);
        header.put(new byte[] {'d','a','t','a'}).putInt((int) pcmBytes);
        try (RandomAccessFile file = new RandomAccessFile(output, "rw")) {
            file.seek(0);
            file.write(header.array());
        }
    }

    @Override public String mode() { return "wav"; }
}
