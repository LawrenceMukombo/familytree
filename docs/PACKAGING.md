# Windows & Android Packaging Guide

Both installable clients reuse the exact built web application from `dist/web`. Always run `npm run build` at the repository root before packaging either client.

## 1. Windows 10/11 (Electron + NSIS)

Located in `desktop-windows/`.

### Prerequisites
- Node.js 20+
- Windows 10/11 x64
- For signed release builds: an Authenticode code-signing certificate (`.pfx` / EV token) configured via environment variables (`CSC_LINK`, `CSC_KEY_PASSWORD`) — never commit certificates or passwords to Git.

### Build & Package Steps
```bash
# 1. Build the shared web app at repo root
npm run build

# 2. Install Electron packaging dependencies
cd desktop-windows
npm install

# 3. Run locally in Electron
npm start

# 4. Build Windows NSIS installer (.exe)
npm run package:win
```

Output installer is written to `desktop-windows/dist/`.
Point the desktop app to your production API server by setting `KINWEAVE_SERVER_URL=https://your-domain.example`.

## 2. Android 10+ (Capacitor)

Located in `mobile-android/`.

### Prerequisites
- Node.js 20+
- Java JDK 17+ (`JAVA_HOME`)
- Android Studio / Android SDK (`ANDROID_HOME`) with Android 10+ (API 29+) platform tools
- Release signing keystore (`.jks`) stored outside source control

### Build & Package Steps
```bash
# 1. Build the shared web app at repo root
npm run build

# 2. Install Capacitor dependencies & add Android project
cd mobile-android
npm install
npm run cap:add:android
npm run cap:sync

# 3. Open in Android Studio or build signed APK/AAB via Gradle
cd android
./gradlew assembleRelease   # or bundleRelease for Play Store AAB
```

### Offline & Permissions Notes
- `capacitor.config.json` bundles `dist/web` directly inside the Android package so the app shell opens immediately offline.
- Camera access is requested by Android only when the user explicitly taps **"Use Camera (Optional)"** in Stories & Media.
