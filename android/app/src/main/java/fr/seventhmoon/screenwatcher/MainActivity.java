package fr.seventhmoon.screenwatcher;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.widget.ArrayAdapter;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.Toast;

public final class MainActivity extends Activity {
    private static final int REQUEST_OVERLAY = 41;
    private static final int REQUEST_AUDIO = 42;

    private Spinner modeSpinner;
    private Spinner audioSpinner;
    private Spinner qualitySpinner;
    private Spinner fpsSpinner;
    private TextView status;
    private Prefs prefs;
    private MediaProjectionManager projectionManager;
    private boolean pendingCapture;
    private boolean pendingShowBubble;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.activity_main);
        prefs = new Prefs(this);
        projectionManager = (MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE);
        bindViews();
        configureSpinners();
        findViewById(R.id.showBubble).setOnClickListener(view -> showBubble());
        findViewById(R.id.hideBubble).setOnClickListener(view -> {
            startService(new Intent(this, CaptureService.class).setAction(CaptureService.ACTION_HIDE));
            status.setText("Bouton fermé. Rouvrez ScreenWatcher pour le relancer.");
        });
        if (Settings.canDrawOverlays(this)) activateBubble(false, false);
        handleIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (pendingShowBubble && Settings.canDrawOverlays(this)) {
            pendingShowBubble = false;
            activateBubble(true, true);
        } else if (Settings.canDrawOverlays(this) && !prefs.bubbleEnabled()) {
            // Une activité déjà présente en mémoire ne repasse pas par onCreate :
            // son retour au premier plan doit donc réarmer la bulle ici aussi.
            activateBubble(false, false);
        }
    }

    private void bindViews() {
        modeSpinner = findViewById(R.id.mode);
        audioSpinner = findViewById(R.id.audio);
        qualitySpinner = findViewById(R.id.quality);
        fpsSpinner = findViewById(R.id.fps);
        status = findViewById(R.id.status);
    }

    private void configureSpinners() {
        setAdapter(modeSpinner, Prefs.MODE_LABELS);
        setAdapter(audioSpinner, Prefs.AUDIO_LABELS);
        setAdapter(qualitySpinner, Prefs.QUALITY_LABELS);
        setAdapter(fpsSpinner, Prefs.FPS_LABELS);
        modeSpinner.setSelection(Prefs.indexOf(Prefs.MODE_VALUES, prefs.mode()));
        audioSpinner.setSelection(Prefs.indexOf(Prefs.AUDIO_VALUES, prefs.audio()));
        qualitySpinner.setSelection(Prefs.indexOf(Prefs.QUALITY_VALUES, prefs.quality()));
        fpsSpinner.setSelection(prefs.fps() == 60 ? 1 : 0);
    }

    private void setAdapter(Spinner spinner, String[] labels) {
        ArrayAdapter<String> adapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item, labels);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        spinner.setAdapter(adapter);
    }

    private void saveSettings() {
        String mode = Prefs.MODE_VALUES[modeSpinner.getSelectedItemPosition()];
        String audio = Prefs.AUDIO_VALUES[audioSpinner.getSelectedItemPosition()];
        if (!"video".equals(mode) && "none".equals(audio)) {
            audio = "system";
            audioSpinner.setSelection(0);
        }
        prefs.save(mode, audio, Prefs.QUALITY_VALUES[qualitySpinner.getSelectedItemPosition()],
                Prefs.FPS_VALUES[fpsSpinner.getSelectedItemPosition()]);
    }

    private void showBubble() {
        saveSettings();
        if (!Settings.canDrawOverlays(this)) {
            pendingShowBubble = true;
            Intent permission = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + getPackageName()));
            startActivityForResult(permission, REQUEST_OVERLAY);
            return;
        }
        activateBubble(true, true);
    }

    private void activateBubble(boolean moveToBackground, boolean announce) {
        Intent service = new Intent(this, CaptureService.class).setAction(CaptureService.ACTION_SHOW);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(service);
        else startService(service);
        status.setText("Bouton actif · toucher pour capturer · maintenir pour fermer.");
        if (announce) Toast.makeText(this, "Bouton ScreenWatcher activé", Toast.LENGTH_SHORT).show();
        if (moveToBackground) moveTaskToBack(true);
    }

    private void handleIntent(Intent intent) {
        if (intent != null && CaptureService.ACTION_REQUEST_CAPTURE.equals(intent.getAction())) {
            startCaptureFlow();
            intent.setAction(null);
        }
    }

    private void startCaptureFlow() {
        saveSettings();
        String audio = prefs.audio();
        if (!"none".equals(audio) && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            pendingCapture = true;
            requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, REQUEST_AUDIO);
            return;
        }
        requestProjection();
    }

    private void requestProjection() {
        pendingCapture = false;
        startActivityForResult(projectionManager.createScreenCaptureIntent(), CaptureService.REQUEST_PROJECTION);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == CaptureService.REQUEST_PROJECTION) {
            if (resultCode != RESULT_OK || data == null) {
                Toast.makeText(this, "Capture annulée", Toast.LENGTH_SHORT).show();
                return;
            }
            Intent service = new Intent(this, CaptureService.class)
                    .setAction(CaptureService.ACTION_START)
                    .putExtra(CaptureService.EXTRA_RESULT_CODE, resultCode)
                    .putExtra(CaptureService.EXTRA_RESULT_DATA, data);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(service);
            else startService(service);
            moveTaskToBack(true);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == REQUEST_AUDIO && pendingCapture) {
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) requestProjection();
            else {
                pendingCapture = false;
                Toast.makeText(this, "Autorisation audio nécessaire pour ce flux", Toast.LENGTH_LONG).show();
            }
        }
    }
}
