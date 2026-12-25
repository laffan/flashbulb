# Phone app

The iOS and Android app, built with [Tauri 2](https://v2.tauri.app). It is the website's participant interface inside a native app that talks to your server.

For how it works inside, see [`README-TECHNICAL.md`](README-TECHNICAL.md).

> **State of this folder.** A signed Android build has been made but not run on a phone. The iOS project has not been generated yet, because that needs a Mac.

## What you need

- [Node.js](https://nodejs.org) 22.22 or later and [Rust](https://rustup.rs)
- **For Android**: Android Studio, with the SDK, NDK and environment variables described in [Tauri's prerequisites](https://v2.tauri.app/start/prerequisites/#android)
- **For iOS**: a Mac with Xcode, plus the iOS steps on [the same page](https://v2.tauri.app/start/prerequisites/#ios)
- **To publish**: an Apple Developer account and a Google Play developer account, both paid

From the top of the repository:

```bash
npm install
```

## Decide the app's identifier first

The identifier is `art.flashbulb.client`, in `src-tauri/tauri.conf.json`. **It cannot be changed after the first upload to a store.** If you want one based on your own domain, change it before generating the iOS project, then regenerate the Android project (see [`README-TECHNICAL.md`](README-TECHNICAL.md#the-android-project)).

## Try it while developing

Start the server, and leave it running:

```bash
npm run dev:server
```

**Android**, with an emulator open or a phone connected:

```bash
npm run android -w @flashbulb/app
```

**iOS**, on a Mac. The first command is needed only once; commit the `src-tauri/gen/apple` folder it creates.

```bash
npm run tauri -w @flashbulb/app ios init
```

```bash
npm run ios -w @flashbulb/app
```

A physical phone must be on the same network as the computer.

To work on the interface alone, `npm run dev -w @flashbulb/app` opens it in a browser at <http://localhost:5174>.

## Build it for release

Tell the app where your server is. The address is built in, so changing it later means releasing a new version.

```bash
cp app/.env.example app/.env
```

Set `VITE_API_BASE` in `app/.env` to your server's `https://` address. The build stops with an explanation if it is missing.

Raise `version` in `src-tauri/tauri.conf.json` for every upload.

### Android

Create a signing key once, and keep the file and its password safe. If you lose them, updating the app gets much harder.

```bash
keytool -genkey -v -keystore ~/flashbulb-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload
```

Create `app/src-tauri/gen/android/keystore.properties`, which git ignores:

```
password=the password you chose
keyAlias=upload
storeFile=/full/path/to/flashbulb-upload.jks
```

Then build the file Google Play accepts:

```bash
npm run android:release -w @flashbulb/app
```

For an APK you can install directly on test phones, without the store:

```bash
npm run tauri -w @flashbulb/app android build -- --apk
```

### iOS

Open the project in Xcode once and choose your team under **Signing & Capabilities**. Then:

```bash
npm run ios:release -w @flashbulb/app
```

Upload the result with Apple's Transporter app, or see [Tauri's App Store guide](https://v2.tauri.app/distribute/app-store/). TestFlight can distribute to invited testers and may be enough for a study.

## What the stores will ask

This app hosts content from its users and sends it to AI services, and both stores have rules about that. Read [Apple's guidelines](https://developer.apple.com/app-store/review/guidelines/) (1.2 and 5.1) and [Google's policy on user-generated content](https://support.google.com/googleplay/android-developer/answer/9876937).

| They ask for | Where it stands |
| --- | --- |
| Reporting content and blocking people | In the app |
| Deleting the account from within the app | In the app |
| Published contact details | Fill in **Admin → Study** |
| Permission before sharing data with third-party AI (Apple 5.1.2) | The consent screen. Name the provider in the text |
| Accepting terms before posting, with prohibited content defined (Google) | Partly: the consent screen comes first, but **you must write the terms** |
| A way to filter objectionable material (Apple 1.2) | **Not built.** Reports are reviewed by hand. Expect a question about this |
| A privacy policy at a public address | **Not written** |

An app that alters people's photos without telling them when may draw questions. Explain the project in the review notes, and include a demo account that has already accepted the consent text.
