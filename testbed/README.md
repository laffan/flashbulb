# Testbed

A macOS app for trying out the prompts, models and connections that will change participants' photos and words. It runs the same decay engine as the server, on pictures you choose, and shows every step beside the original.

For how it works inside, see [`README-TECHNICAL.md`](README-TECHNICAL.md).

> **State of this folder.** The app has been run natively on Linux and checked against the macOS toolchain, but it has not been run on a Mac yet.

## Run it

You need a Mac with macOS 13.3 or later, [Node.js](https://nodejs.org) 22.22 or later, [Rust](https://rustup.rs), and Apple's command line tools (`xcode-select --install`). From the top of the repository:

```bash
npm install
```

```bash
npm run mac -w @flashbulb/testbed
```

The first start compiles for a few minutes. Later ones take seconds.

To build an app for the Applications folder:

```bash
npm run mac:release -w @flashbulb/testbed
```

The result is in `testbed/src-tauri/target/release/bundle/`. It is not signed with an Apple certificate. That is fine on the Mac that built it; another Mac will refuse to open it until it is [signed and notarized](https://v2.tauri.app/distribute/sign/macos/).

## Use it

**Bench** is where you experiment.

1. Drop in a photo, or use the built-in drawing. Add a caption, a location and comments if you want to see those change.
2. Under **Changes**, choose **By chance** to let the profile's probabilities decide, as they will for participants, or **Chosen** to run exactly the changes you tick.
3. Press **Run step 1**, or **Run to the end** to see a whole life at once.
4. Click any picture to compare it with the original, and to read the exact prompts sent and how long each call took.
5. Edit the profile, then press **New run**. Earlier runs stay on the page, so you can compare the two.
6. **Export** saves a run as a folder: the pictures, and a `run.json` with every prompt and setting.

**Decay profile** is the same editor as in the admin page. **Import** and **Export** use the same file format.

**Connections** holds your AI providers. Keys are stored in the macOS Keychain. After you rebuild the app, macOS may ask whether it may read them again; that is normal for an unsigned app.

**Server** connects to your running server with your admin login. There you can open the server's active profile here, send yours and make it active, and send a connection with its key.

A new testbed starts with the simulator, which needs no account and makes no requests. To use a real model, add a connection and choose it in the decay profile.

## Costs and privacy

- **Run to the end** can make dozens of model calls. The app counts them as they finish. **Stop** cancels the one in progress, though the provider may still charge for it.
- Pictures go to whichever provider the profile names. Do not use participants' photos here unless your protocol allows it.
- Pictures and words are forgotten when you close the app, unless you export them.
