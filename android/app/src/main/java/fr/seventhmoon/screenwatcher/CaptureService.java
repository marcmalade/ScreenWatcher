package fr.seventhmoon.screenwatcher;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.ServiceInfo;
import android.graphics.PixelFormat;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.provider.Settings;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class CaptureService extends Service {
    static final String ACTION_SHOW = "fr.seventhmoon.screenwatcher.SHOW";
    static final String ACTION_HIDE = "fr.seventhmoon.screenwatcher.HIDE";
    static final String ACTION_REQUEST_CAPTURE = "fr.seventhmoon.screenwatcher.REQUEST_CAPTURE";
    static final String ACTION_START = "fr.seventhmoon.screenwatcher.START";
    static final String ACTION_STOP = "fr.seventhmoon.screenwatcher.STOP";
    static final int REQUEST_PROJECTION = 73;
    static final String EXTRA_RESULT_CODE = "result_code";
    static final String EXTRA_RESULT_DATA = "result_data";

    private static final int NOTIFICATION_ID = 2601;
    private static final String CHANNEL_ID = "screenwatcher_capture";

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private WindowManager windowManager;
    private WindowManager.LayoutParams overlayParams;
    private FrameLayout overlay;
    private Prefs prefs;
    private CaptureEngine engine;
    private boolean recording;
    private boolean stopping;

    @Override
    public void onCreate() {
        super.onCreate();
        prefs = new Prefs(this);
        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null && !prefs.bubbleEnabled()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        String action = intent == null ? ACTION_SHOW : intent.getAction();
        if (ACTION_SHOW.equals(action)) {
            prefs.setBubbleEnabled(true);
            startIdleForeground();
            showIdleBubble();
        }
        else if (ACTION_HIDE.equals(action)) {
            dismissBubble(false);
        } else if (ACTION_START.equals(action)) {
            prefs.setBubbleEnabled(true);
            beginCapture(intent);
        } else if (ACTION_STOP.equals(action)) {
            stopCapture();
        }
        return START_STICKY;
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    private void showIdleBubble() {
        if (!prefs.bubbleEnabled() || !Settings.canDrawOverlays(this) || recording || stopping) return;
        ensureOverlay(dp(72), dp(72));
        overlay.animate().cancel();
        overlay.setAlpha(1f);
        overlay.setScaleX(1f);
        overlay.setScaleY(1f);
        overlay.setBackgroundColor(0x00000000);
        overlay.removeAllViews();
        View button = new View(this);
        button.setBackgroundResource(R.drawable.bubble_red);
        button.setContentDescription("Démarrer une capture. Appui long pour fermer ScreenWatcher.");
        FrameLayout.LayoutParams buttonParams = new FrameLayout.LayoutParams(dp(58), dp(58), Gravity.CENTER);
        overlay.addView(button, buttonParams);
        button.setOnTouchListener(new DragTapListener(this::requestCapture, () -> dismissBubble(true)));
    }

    private void requestCapture() {
        if (recording || stopping) return;
        Intent activity = new Intent(this, MainActivity.class)
                .setAction(ACTION_REQUEST_CAPTURE)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        startActivity(activity);
    }

    private void showRecordingBubble(String text, boolean stopEnabled) {
        ensureOverlay(dp(294), dp(72));
        overlay.setAlpha(0.48f);
        overlay.setBackgroundResource(R.drawable.panel_background);
        overlay.removeAllViews();

        View stop = new View(this);
        stop.setBackgroundResource(R.drawable.bubble_stop);
        FrameLayout.LayoutParams stopParams = new FrameLayout.LayoutParams(dp(44), dp(44));
        stopParams.gravity = Gravity.CENTER_VERTICAL | Gravity.START;
        stopParams.leftMargin = dp(14);
        overlay.addView(stop, stopParams);
        if (stopEnabled) stop.setOnClickListener(view -> stopCapture());

        TextView status = new TextView(this);
        status.setText(text);
        status.setTextColor(0xfff4f6f8);
        status.setTextSize(12);
        status.setGravity(Gravity.CENTER_VERTICAL);
        FrameLayout.LayoutParams textParams = new FrameLayout.LayoutParams(dp(214), dp(60));
        textParams.gravity = Gravity.CENTER_VERTICAL | Gravity.END;
        textParams.rightMargin = dp(10);
        overlay.addView(status, textParams);
        status.setOnTouchListener(new DragTapListener(null, null));
    }

    private void showSuccessBubble() {
        ensureOverlay(dp(72), dp(72));
        overlay.setAlpha(1f);
        overlay.setBackgroundColor(0x00000000);
        overlay.removeAllViews();
        TextView check = new TextView(this);
        check.setText("✓");
        check.setGravity(Gravity.CENTER);
        check.setTextColor(0xff07150e);
        check.setTextSize(28);
        check.setBackgroundResource(R.drawable.bubble_green);
        overlay.addView(check, new FrameLayout.LayoutParams(dp(58), dp(58), Gravity.CENTER));
        mainHandler.postDelayed(() -> {
            if (prefs.bubbleEnabled()) showIdleBubble();
        }, 2000);
    }

    private void ensureOverlay(int width, int height) {
        if (overlay == null) {
            overlay = new FrameLayout(this);
            int overlayFlags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                    | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN;
            // Les builds distribués excluent la bulle de la capture. Le build
            // debug la laisse visible afin de permettre la QA par capture ADB.
            if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) == 0)
                overlayFlags |= WindowManager.LayoutParams.FLAG_SECURE;
            overlayParams = new WindowManager.LayoutParams(
                    width, height,
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                            ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                            : WindowManager.LayoutParams.TYPE_PHONE,
                    overlayFlags,
                    PixelFormat.TRANSLUCENT);
            overlayParams.gravity = Gravity.TOP | Gravity.START;
            overlayParams.x = prefs.bubbleX();
            overlayParams.y = prefs.bubbleY();
            windowManager.addView(overlay, overlayParams);
        } else {
            overlayParams.width = width;
            overlayParams.height = height;
            windowManager.updateViewLayout(overlay, overlayParams);
        }
    }

    private void removeOverlay() {
        if (overlay != null) {
            overlay.animate().cancel();
            windowManager.removeView(overlay);
            overlay = null;
            overlayParams = null;
        }
    }

    private void dismissBubble(boolean fromLongPress) {
        if (recording || stopping) {
            Toast.makeText(this, "Arrêtez d’abord la capture.", Toast.LENGTH_SHORT).show();
            return;
        }
        prefs.setBubbleEnabled(false);
        if (fromLongPress && overlay != null) overlay.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
        Runnable finish = () -> {
            removeOverlay();
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            Toast.makeText(this, "Bouton fermé · rouvrez ScreenWatcher pour le relancer", Toast.LENGTH_LONG).show();
        };
        if (overlay == null) finish.run();
        else overlay.animate().alpha(0f).scaleX(0.68f).scaleY(0.68f).setDuration(180).withEndAction(finish).start();
    }

    private void beginCapture(Intent intent) {
        if (recording || stopping) return;
        showRecordingBubble("Préparation de la capture…", false);
        startCaptureForeground("Préparation…");
        int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, 0);
        Intent resultData = Build.VERSION.SDK_INT >= 33
                ? intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent.class)
                : intent.getParcelableExtra(EXTRA_RESULT_DATA);
        worker.execute(() -> {
            try {
                MediaProjectionManager manager = (MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE);
                MediaProjection projection = manager.getMediaProjection(resultCode, resultData);
                if (projection == null) throw new IllegalStateException("Autorisation de capture invalide.");
                engine = "wav".equals(prefs.mode())
                        ? new WavRecorder(this, projection, prefs.audio())
                        : new ProjectionRecorder(this, projection, prefs.mode(), prefs.audio(), prefs.quality(), prefs.fps());
                engine.start();
                recording = true;
                mainHandler.post(() -> showRecordingBubble(
                        "video".equals(prefs.mode()) ? "REC · MP4 H.264 · toucher pour arrêter" : "REC · " + prefs.mode().toUpperCase() + " · toucher pour arrêter", true));
            } catch (Exception error) {
                engine = null;
                mainHandler.post(() -> fail(error));
            }
        });
    }

    private void stopCapture() {
        if ((!recording && engine == null) || stopping) return;
        stopping = true;
        recording = false;
        showRecordingBubble("Finalisation et ajout à la médiathèque…", false);
        updateNotification("Finalisation…");
        CaptureEngine current = engine;
        worker.execute(() -> {
            try {
                File file = current.stop();
                Uri published = OutputPublisher.publish(this, file, current.mode());
                if (!file.delete()) file.deleteOnExit();
                engine = null;
                stopping = false;
                mainHandler.post(() -> {
                    startIdleForeground();
                    showSuccessBubble();
                    Toast.makeText(this, "Capture enregistrée · " + published.getLastPathSegment(), Toast.LENGTH_LONG).show();
                });
            } catch (Exception error) {
                engine = null;
                stopping = false;
                mainHandler.post(() -> fail(error));
            }
        });
    }

    private void fail(Exception error) {
        recording = false;
        stopping = false;
        startIdleForeground();
        showIdleBubble();
        Toast.makeText(this, "ScreenWatcher · " + error.getMessage(), Toast.LENGTH_LONG).show();
    }

    private void createNotificationChannel() {
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "Bouton ScreenWatcher", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Maintient le bouton de capture disponible après la fermeture de l’application");
        getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    private Notification notification(String text, boolean capturing) {
        PendingIntent action = PendingIntent.getService(this, capturing ? 7 : 8,
                new Intent(this, CaptureService.class).setAction(capturing ? ACTION_STOP : ACTION_HIDE),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent open = PendingIntent.getActivity(this, 9,
                new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_launcher)
                .setContentTitle("ScreenWatcher")
                .setContentText(text)
                .setContentIntent(open)
                .setOngoing(true)
                .setCategory(Notification.CATEGORY_SERVICE)
                .addAction(new Notification.Action.Builder(null, capturing ? "Arrêter" : "Masquer", action).build())
                .build();
    }

    private void startIdleForeground() {
        if (!prefs.bubbleEnabled()) return;
        Notification notification = notification("Bouton actif · appui long pour le fermer", false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
            startForeground(NOTIFICATION_ID, notification, 0);
        else startForeground(NOTIFICATION_ID, notification);
    }

    private void startCaptureForeground(String text) {
        Notification notification = notification(text, true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            int types = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;
            if ("mic".equals(prefs.audio()) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R)
                types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            startForeground(NOTIFICATION_ID, notification, types);
        } else startForeground(NOTIFICATION_ID, notification);
    }

    private void updateNotification(String text) {
        getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, notification(text, true));
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    @Override
    public void onDestroy() {
        removeOverlay();
        worker.shutdownNow();
        super.onDestroy();
    }

    private final class DragTapListener implements View.OnTouchListener {
        private final Runnable tap;
        private final Runnable longPress;
        private int startX, startY;
        private float downRawX, downRawY;
        private boolean moved;
        private boolean longPressed;
        private Runnable pendingLongPress;

        DragTapListener(Runnable tap, Runnable longPress) {
            this.tap = tap;
            this.longPress = longPress;
        }

        @Override
        public boolean onTouch(View view, MotionEvent event) {
            if (overlayParams == null) return false;
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) {
                startX = overlayParams.x;
                startY = overlayParams.y;
                downRawX = event.getRawX();
                downRawY = event.getRawY();
                moved = false;
                longPressed = false;
                if (longPress != null) {
                    pendingLongPress = () -> {
                        if (!moved && overlayParams != null) {
                            longPressed = true;
                            longPress.run();
                        }
                    };
                    mainHandler.postDelayed(pendingLongPress, 700);
                }
                return true;
            }
            if (event.getActionMasked() == MotionEvent.ACTION_MOVE) {
                int dx = Math.round(event.getRawX() - downRawX);
                int dy = Math.round(event.getRawY() - downRawY);
                moved |= Math.abs(dx) > dp(5) || Math.abs(dy) > dp(5);
                if (moved && pendingLongPress != null) mainHandler.removeCallbacks(pendingLongPress);
                overlayParams.x = Math.max(0, startX + dx);
                overlayParams.y = Math.max(0, startY + dy);
                windowManager.updateViewLayout(overlay, overlayParams);
                return true;
            }
            if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                if (pendingLongPress != null) mainHandler.removeCallbacks(pendingLongPress);
                if (longPressed || overlayParams == null) return true;
                prefs.saveBubble(overlayParams.x, overlayParams.y);
                if (!moved && tap != null) tap.run();
                return true;
            }
            if (event.getActionMasked() == MotionEvent.ACTION_CANCEL && pendingLongPress != null) {
                mainHandler.removeCallbacks(pendingLongPress);
                return true;
            }
            return false;
        }
    }
}
