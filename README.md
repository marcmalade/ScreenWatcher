# ScreenWatcher

ScreenWatcher est un sampleur vidéo et audio discret pour Windows 10/11 et Android 10+. Son bouton flottant reste au-dessus des autres fenêtres, se déplace à la souris ou au doigt et lance une capture en un geste.

## Installer et utiliser

1. Lancer `dist/ScreenWatcher-Setup-0.3.0-x64.exe`.
2. Au repos, seul le bouton rouge est visible ; le déplacer directement par sa marge transparente.
3. Faire un clic droit sur le bouton pour ouvrir les réglages.
4. Cliquer pour démarrer : la mini-interface translucide reste visible jusqu’à la fin réelle de l’encodage.
5. Cliquer une seconde fois pour arrêter. Un bouton vert avec check confirme la réussite pendant deux secondes.

Les fichiers sont enregistrés par défaut dans `Vidéos\ScreenWatcher`. L’icône de la zone de notification permet de rouvrir l’interface si elle a été masquée. Le bouton est exclu de la capture sous Windows 10 version 2004 et versions ultérieures. Par défaut, ScreenWatcher démarre avec Windows ; ce comportement se désactive dans **Confort et discrétion**.

## Formats

- **MP4 H.264** : format universel à framerate constant, audio AAC, qualité élevée, 30 ou 60 FPS.
- **MP4 HEVC/H.265** : fichiers plus compacts pour les appareils et logiciels récents.
- **MKV H.264** : conteneur robuste adapté aux captures longues.
- **WebM VP9/Opus** : conserve le flux de capture natif et finalise presque immédiatement.
- **WAV** : PCM 16 bits, 48 kHz, stéréo, sans compression.
- **MP3** : stéréo, 48 kHz, 320 kb/s.

Les modes Auto, 1080p maximum et 2160p/4K maximum ne grossissent jamais une source plus petite. La capture peut viser un écran complet ou une fenêtre ouverte, avec ou sans curseur.

## Audio et commandes

- Son du système, microphone seul, mix système + microphone, ou vidéo silencieuse.
- Niveau du microphone réglable jusqu’à 150 %.
- Pause et reprise sans insérer de silence dans le fichier.
- Décompte optionnel de 3 ou 5 secondes.
- Raccourci global `Ctrl + *` pour démarrer ou arrêter, avec prise en charge de la touche `*` principale et du pavé numérique.
- Notification Windows lorsque le fichier est prêt.

Pendant une capture, le widget devient transparent et retrouve son contraste au survol. Il s’estompe également lorsqu’une application plein écran ou une autre fenêtre prend le focus. Ces deux comportements, comme le petit timer optionnel, se règlent dans le volet avancé.

## Android

Le projet natif se trouve dans `android/`. L’APK de test est généré sous le nom `dist/ScreenWatcher-Android-0.3.1-debug.apk` et s’installe sur Android 10 ou ultérieur.

- Ouvrir l’app active ou réactive automatiquement la bulle rouge.
- La bulle reste disponible après la fermeture de l’app et après le redémarrage de l’appareil.
- Un appui long de 700 ms, confirmé par une vibration et une animation, la ferme jusqu’à la prochaine ouverture de ScreenWatcher.
- Une action **Masquer** est aussi disponible dans la notification persistante Android.
- Bulle rouge déplaçable au-dessus des applications sans déclencher l’appui long pendant le glissement.
- Panneau translucide pendant la capture et la finalisation, puis check vert pendant deux secondes.
- Vidéo MP4 H.264 en résolution native ou 1080p maximum, à 30 ou 60 FPS.
- Audio interne Android, microphone ou vidéo silencieuse.
- Audio seul en WAV PCM ou M4A AAC, le format natif moderne disponible sans dépendance d’encodage externe.
- Fichiers publiés dans `Movies/ScreenWatcher` ou `Music/ScreenWatcher`.

Android affiche obligatoirement son dialogue de consentement avant chaque nouvelle projection d’écran. L’audio interne n’est capturable que si l’application source l’autorise ; les contenus protégés ou DRM restent volontairement exclus.

L’export H.264 essaie automatiquement l’accélération AMD AMF, NVIDIA NVENC ou Intel Quick Sync adaptée à la machine. Media Foundation puis `libx264` servent de solutions de repli. La phase de finalisation peut donc prendre quelques secondes après l’arrêt, surtout en 4K ou sans encodeur matériel.

## Conseils de performance

- Commencer avec **Auto + 30 FPS**, qui convient à la majorité des captures.
- Utiliser 60 FPS pour les jeux ou les mouvements rapides.
- Le mode 2160p ne produit de 4K que si l’écran source est lui-même en 4K.
- Pendant l’enregistrement, les données sont écrites progressivement dans un fichier temporaire : la totalité de la capture n’est pas conservée en mémoire vive.

## Développement

Prérequis : Node.js et npm.

```powershell
npm install
npm start
npm run check
npm test
npm run dist
```

`npm run dist` génère l’installateur Windows x64 dans `dist/`. Les tests comprennent de vrais exports FFmpeg en MP3 et MP4, en plus des tests unitaires.

Pour Android, avec le SDK configuré dans `ANDROID_HOME` :

```powershell
cd android
.\gradlew.bat :app:assembleDebug
adb install -r app\build\outputs\apk\debug\app-debug.apk
```

Le projet utilise une architecture Electron sécurisée (`contextIsolation`, renderer sandboxé, API IPC minimale) et embarque FFmpeg pour que l’installateur soit autonome.

## Limites actuelles

- La sélection libre d’une zone rectangulaire n’est pas encore présente ; les écrans complets et fenêtres sont pris en charge.
- Le microphone dépend des autorisations de confidentialité Windows et du matériel audio disponible.
- Android propose M4A/AAC plutôt que MP3 afin de rester léger et entièrement natif.
- Les contenus protégés par DRM peuvent apparaître noirs ou muets et ScreenWatcher ne tente pas de contourner ces protections.

Utilisez ScreenWatcher uniquement pour des contenus que vous avez le droit d’enregistrer, dans le respect de la vie privée et des règles des services concernés.

## Licences

Le code de ScreenWatcher est distribué sous licence MIT. Le binaire FFmpeg embarqué par `ffmpeg-static` est distribué sous GPL-3.0-or-later et conserve ses propres obligations de licence.

Création : **SeventhMoon 2026 / Arthur Lombard**.
