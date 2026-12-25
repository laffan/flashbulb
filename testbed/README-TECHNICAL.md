# Testbed: how it works

For anyone, human or coding agent, about to change this folder. Everyday use is in [`README.md`](README.md).

## Shape

Tauri 2, with a React page. The decay logic comes from `@flashbulb/engine` ([`../server/engine`](../server/README-TECHNICAL.md)); the profile and connection editors come from the admin page in [`../frontend`](../frontend/README-TECHNICAL.md).

```
src/
  Testbed.tsx     tabs and what is shared between them
  Bench.tsx       photo, runs, comparison
  Pages.tsx       decay profile, connections, server
  runner.ts       one step of decay: the counterpart of server/src/decay/step.ts
  image.ts        crop, resize and simulate on a canvas
  store.ts        what is remembered between sessions; supplies the engine's Host
  native.ts       everything asked of the Mac, with stand-ins for a plain browser
  export.ts       turns a run into files
src-tauri/src/
  main.rs         registers the commands below
  secrets.rs      secret_get, secret_set, secret_delete (Keychain)
  files.rs        save_file, save_folder
test/             the runner, against a stand-in provider
```

## Keep it faithful to the server

The testbed is useful only if it predicts what participants will see. **Prompt building, planning, model calls and reply cleaning belong in the engine**, never here. `runner.ts` repeats the server's rules about failures and refusals over data in memory instead of a database, so change it together with `server/src/decay/step.ts`.

Differences that remain:

- Images are resized and encoded by the webview's canvas rather than `sharp`, so compression differs slightly. The simulator's image effect is a separate implementation that looks similar.
- A post's age is the time the schedule implies, not real time.
- Every comment takes part from step 1. The server waits until a comment is as old as `firstStepHours`.
- There is no daily limit and no retry.

## Decisions

**Requests are made from Rust** (`tauri-plugin-http`), so providers' CORS rules do not apply. The page passes an empty `Origin`, which makes the plugin send none, as when the server calls. This needs the plugin's `unsafe-headers` feature; without it, some providers reject the request as coming from a browser.

**Any https address is allowed**, plus `localhost` over http, because you type in the provider yourself. See `capabilities/default.json`.

**Keys are in the Keychain**, one item per connection under the service `art.flashbulb.testbed`. The page reads a key only when a run or test needs it, and a copy stays in memory until the app closes. On Linux or Windows, and in a plain browser, keys are kept in memory only.

**The page cannot name a file path.** It hands over a file's contents, and Rust opens the system's save dialog. A bug in the page cannot write elsewhere.

**`localStorage` holds the draft profile and connection settings**, never keys, pictures or words. The server login lasts until the app closes.

**`dragDropEnabled` is false** in `tauri.conf.json`. Otherwise Tauri intercepts dropped files and the page's own drop area gets nothing.

**No `window.confirm`.** It does nothing in this webview; use `confirm.ts` from the frontend.

## Developing without a Mac

`npm run dev:testbed`, from the top of the repository, opens the page in a browser at <http://localhost:5175>. Keys last until you close it, files download, and most real providers are blocked by CORS. `npm run mac` also works on Linux with Tauri's prerequisites installed.

## Tests

```bash
npm test -w @flashbulb/testbed
```

```bash
cargo test --manifest-path testbed/src-tauri/Cargo.toml
```

The second needs `testbed/dist` to exist; run `npm run build -w @flashbulb/testbed` first.

## Check these on a Mac

- [ ] Keychain: save a key, restart, run a step; then delete the connection and look in Keychain Access
- [ ] Both save dialogs, including cancelling
- [ ] Dropping a photo from Finder and from Photos, including HEIC
- [ ] The packaged app, not only `npm run mac`
