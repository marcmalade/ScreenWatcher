<p align="center">
  <img src="assets/seventh-moon-labs.png" width="324" alt="Seventh Moon Labs">
</p>

<h1 align="center">ScreenWatcher</h1>

**English** · [Release notes](RELEASE_NOTES.md) · [SHA-256](https://github.com/marcmalade/ScreenWatcher/releases/download/v0.4.1/ScreenWatcher-Setup-0.4.1-x64.exe.sha256)

<p align="center">
  <a href="https://github.com/marcmalade/ScreenWatcher/releases/download/v0.4.1/ScreenWatcher-Setup-0.4.1-x64.exe"><img src="docs/media/download-en.svg" width="396" alt="Download for Windows x64"></a>
</p>

## Screenshots

Click a screenshot to view it full size. The Windows interface is in French.

<table>
  <tr>
    <td align="center" width="33%" valign="top">
      <strong>Screen or window</strong><br>
      <a href="docs/media/video.png"><img src="docs/media/video.png" width="100%" alt="ScreenWatcher recording settings with the primary display, system audio and 30 FPS selected"></a>
    </td>
    <td align="center" width="33%" valign="top">
      <strong>Audio only</strong><br>
      <a href="docs/media/audio.png"><img src="docs/media/audio.png" width="100%" alt="MP3 recording at 320 kb/s with system audio"></a>
    </td>
    <td align="center" width="33%" valign="top">
      <strong>Advanced settings</strong><br>
      <a href="docs/media/advanced.png"><img src="docs/media/advanced.png" width="100%" alt="Output folder, transparency, timer, startup, notifications and keyboard shortcut"></a>
    </td>
  </tr>
</table>

**0.4.1** · Windows 10 and 11 · x64 · [Download the installer](https://github.com/marcmalade/ScreenWatcher/releases/download/v0.4.1/ScreenWatcher-Setup-0.4.1-x64.exe)

Keep a small red button above your work. Click once to record a window, a whole display or just the sound you hear. Click again to save the clip. ScreenWatcher includes FFmpeg, so you can start recording as soon as setup finishes.

## Install and record

1. Download [ScreenWatcher-Setup-0.4.1-x64.exe](https://github.com/marcmalade/ScreenWatcher/releases/download/v0.4.1/ScreenWatcher-Setup-0.4.1-x64.exe). To verify the file, run `Get-FileHash .\ScreenWatcher-Setup-0.4.1-x64.exe -Algorithm SHA256` in PowerShell from your download folder and compare the result with the [checksum](https://github.com/marcmalade/ScreenWatcher/releases/download/v0.4.1/ScreenWatcher-Setup-0.4.1-x64.exe.sha256).
2. Run the installer and open ScreenWatcher. Right-drag the red button to move it. On a touchscreen, hold it for half a second and drag.
3. Right-click the button to open settings. Choose **Vidéo**, **WAV** or **MP3**. For video, pick a display or window under **Écran ou fenêtre**. Choose the sound source under **Flux audio**.
4. Close settings and click the red button. Use pause to skip a section, then click stop. The green check mark means your file is ready.
5. Find the clip in `Videos\ScreenWatcher` or select **Ouvrir les captures**. Double-click the tray icon to bring the button back into view.

## Explore ScreenWatcher

| To capture | Choose |
| --- | --- |
| A tutorial with narration | **Vidéo** → **Système + microphone**. Adjust microphone gain and choose a 3 or 5 second countdown. |
| A clip for editing or sharing | **MP4** with H.264 for compatibility or HEVC for smaller files. **MKV** also supports H.264. |
| A clip you need immediately | **WebM** keeps the original VP9 and Opus streams to minimize processing after you stop. |
| Audio for a sampler | **WAV** for uncompressed stereo PCM at 48 kHz, or **MP3** for 320 kb/s stereo. |

**Video.** Record at 30 or 60 FPS. Keep the original resolution or set a limit from 360p to 2160p. Portrait and landscape sources keep their aspect ratio. Smaller sources stay at their original size.

**Controls.** Open **Réglages avancés** to change the output folder, show the timer, adjust transparency or enable the **Ctrl + \*** shortcut. To disable automatic startup, turn off **Lancer avec Windows**.

## Build from source

On Windows x64 with Node.js and npm installed, run each command from the project root.

```powershell
npm ci
npm run check
npm test
npm start
```

Run `npm run dist` to build the installer in `dist\`.

ScreenWatcher is released under the [MIT License](LICENSE). The bundled FFmpeg binary is distributed separately under GPL-3.0-or-later via [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static).

**Seventh Moon Labs** · Arthur Lombard
