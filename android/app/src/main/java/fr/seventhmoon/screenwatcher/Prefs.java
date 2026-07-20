package fr.seventhmoon.screenwatcher;

import android.content.Context;
import android.content.SharedPreferences;

final class Prefs {
    static final String[] MODE_LABELS = { "Vidéo · MP4 H.264", "Audio · WAV", "Audio · M4A AAC" };
    static final String[] MODE_VALUES = { "video", "wav", "m4a" };
    static final String[] AUDIO_LABELS = { "Audio interne", "Microphone", "Sans audio" };
    static final String[] AUDIO_VALUES = { "system", "mic", "none" };
    static final String[] QUALITY_LABELS = { "Auto · résolution native", "1080p maximum" };
    static final String[] QUALITY_VALUES = { "native", "1080" };
    static final String[] FPS_LABELS = { "30 FPS", "60 FPS" };
    static final int[] FPS_VALUES = { 30, 60 };

    private final SharedPreferences data;

    Prefs(Context context) {
        data = context.getSharedPreferences("screenwatcher", Context.MODE_PRIVATE);
    }

    String mode() { return data.getString("mode", "video"); }
    String audio() { return data.getString("audio", "system"); }
    String quality() { return data.getString("quality", "native"); }
    int fps() { return data.getInt("fps", 30); }
    int bubbleX() { return data.getInt("bubble_x", 20); }
    int bubbleY() { return data.getInt("bubble_y", 220); }
    boolean bubbleEnabled() { return data.getBoolean("bubble_enabled", false); }

    void save(String mode, String audio, String quality, int fps) {
        data.edit().putString("mode", mode).putString("audio", audio)
                .putString("quality", quality).putInt("fps", fps).apply();
    }

    void saveBubble(int x, int y) {
        data.edit().putInt("bubble_x", x).putInt("bubble_y", y).apply();
    }

    void setBubbleEnabled(boolean enabled) {
        data.edit().putBoolean("bubble_enabled", enabled).apply();
    }

    static int indexOf(String[] values, String wanted) {
        for (int i = 0; i < values.length; i++) if (values[i].equals(wanted)) return i;
        return 0;
    }
}
