# SAI DURGA AI – JARVIS · Android APK & Google Play AAB Build Guide

This project is configured with **Capacitor Android** (`com.saidurga.jarviserp`) and an automated **GitHub Actions** workflow (`.github/workflows/android-build.yml`) that builds genuine, installable **`.apk`** files and Google Play Console **`.aab`** bundles.

---

## Android App Details
- **App Name:** `SAI DURGA JARVIS`
- **Package ID:** `com.saidurga.jarviserp`
- **Default Version:** `versionCode 1` · `versionName "1.0.0"`
- **Permissions Configured:** `INTERNET`, `ACCESS_NETWORK_STATE`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`
- **Icons & Splash:** Generated across `mdpi`, `hdpi`, `xhdpi`, `xxhdpi`, `xxxhdpi` + Deep Navy adaptive background (`#091930`)

---

## Step 1: Connect Backend Server URL (Recommended)
Because this ERP uses a Node.js/Express backend (`/api/erp/*` and `/api/jarvis/*` with your `GEMINI_API_KEY` kept safely on the server), point the Android app to your deployed HTTPS server URL:

1. In your GitHub repository, open **Settings → Secrets and variables → Actions → Variables**.
2. Click **New repository variable**:
   - Name: `CAPACITOR_SERVER_URL`
   - Value: Your deployed HTTPS URL (e.g. `https://your-live-erp-domain.run.app`)

---

## Step 2: Create Your Play Console Upload Keystore (One-Time Setup)
Google Play Console requires your `.aab` file to be signed with your **upload keystore**. Keep this `.jks` file safely backed up — never lose it or commit it to Git!

Run this on any computer with Java installed (`keytool` comes with JDK):

```bash
keytool -genkey -v \
  -keystore sai-durga-upload.jks \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -alias saidurga-key
```

Convert the `.jks` file to Base64 so GitHub Actions can sign builds securely:

- **macOS / Linux:**
  ```bash
  base64 -w 0 sai-durga-upload.jks
  ```
  *(On macOS use `base64 -i sai-durga-upload.jks | pbcopy`)*
- **Windows PowerShell:**
  ```powershell
  [Convert]::ToBase64String([IO.File]::ReadAllBytes("sai-durga-upload.jks")) | Set-Clipboard
  ```

---

## Step 3: Add GitHub Actions Secrets
In GitHub: **Settings → Secrets and variables → Actions → Secrets → New repository secret**, add these 4 secrets:

| Secret Name | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Base64 string of `sai-durga-upload.jks` |
| `ANDROID_KEYSTORE_PASSWORD` | Your keystore password |
| `ANDROID_KEY_ALIAS` | `saidurga-key` |
| `ANDROID_KEY_PASSWORD` | Your key password (usually same as keystore password) |

*(Note: Even before adding these secrets, GitHub Actions still builds `SAI-DURGA-JARVIS-debug.apk` so you can test on your phone immediately. Once all 4 secrets are set, every run also builds `SAI-DURGA-JARVIS-release-signed.apk` and `SAI-DURGA-JARVIS-playstore-signed.aab`.)*

---

## Step 4: Run Build & Download APK / AAB
1. Push your code to the `main` (or `master`) branch on GitHub — or open the **Actions** tab → **Android APK & Play Store AAB Build** → **Run workflow**.
2. Wait ~3–5 minutes for the workflow to finish green.
3. Scroll to **Artifacts** at the bottom of the workflow run:
   - Download **`SAI-DURGA-JARVIS-APK`** → Unzip → Copy `.apk` to your Android phone → Tap to install (*Allow from this source* if prompted).
   - Download **`SAI-DURGA-JARVIS-PlayStore-AAB`** → Unzip → Upload **`SAI-DURGA-JARVIS-playstore-signed.aab`** directly to **Google Play Console → Testing / Production → Create new release**.

---

## Local Build Commands (Optional, on a PC with Android Studio / JDK 21)
```bash
npm install
npm run build
npx cap sync android
cd android
./gradlew assembleDebug        # Outputs android/app/build/outputs/apk/debug/app-debug.apk
./gradlew bundleRelease        # Outputs android/app/build/outputs/bundle/release/app-release.aab
```
