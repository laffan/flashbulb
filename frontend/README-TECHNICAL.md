# Website and admin: how it works

For anyone, human or coding agent, about to change this folder. Everyday use is in [`README.md`](README.md).

## Shape

React 19, React Router and Vite. No state library, no component library, no CSS framework.

```
src/
  main.tsx        the website's entry point (the phone app has its own)
  App.tsx         login, consent and routes
  platform.ts     the few things that differ between website, app and testbed
  api.ts          every API call, typed with the server's own response types
  hooks.ts        useLoad, useAction, paging, the session
  photo.ts        decode, crop, draw and encode a photo
  filters.ts      the filters
  confirm.ts      "Are you sure?" as an in-page dialog
  styles.css      everything except the admin
  components/     shared pieces
  pages/          one file per screen or small group of screens
  admin/          the admin page, loaded only when opened
test/             filter and crop arithmetic
```

This package is also a library. The phone app and the testbed import its source directly (`@flashbulb/frontend/App.tsx`), so a change here can affect all three. Run `npm run build:all` after changing anything they share.

## Things to know before changing it

**`platform` is the only place that knows where the code is running.** It is set once, before rendering. Use `mediaUrl(path)` for photo links and `platform.fetch` through `api.ts` for requests. Do not write `if (isApp)` in a page.

**The admin arrives as a prop.** `main.tsx` passes a lazy-loaded admin page to `App`. The phone app does not pass one, so no admin code ends up in the store build.

**Do not use `window.confirm`, `alert` or `prompt` in anything the phone app or testbed shows.** In Tauri's webview on iOS and macOS, `confirm` returns `false` without showing anything, so the button would seem dead. Use `await confirm(question, action)` from `confirm.ts`. The one remaining `prompt`, for resetting a password in the admin, only runs in a real browser.

**Types come from the server.** `server/src/api-types.ts` is imported as types only. Change a response there and the type checker shows every place to update.

**Filters are arithmetic on pixels**, not CSS or canvas `filter`, because WebKit's canvas support for those is unreliable and the preview must match the shared photo. The preview and the final image use the same function at different sizes. A new filter is one line in `FILTERS`.

**Photos are processed before upload.** The browser decodes (honouring rotation), crops to one of three shapes, applies the filter and sends a JPEG. This also turns HEIC into JPEG wherever the system can read it. The server processes the photo again and does not trust any of this.

**Camera.** With a mouse, "Take a photo" opens a live preview with `getUserMedia`. On a phone it is a file input with `capture`, which opens the system camera, so the app needs no camera permission of its own on Android.

**Consent.** When the server answers `consent_required`, `App` shows the consent screen in place of everything else. This happens at signup and again whenever the consent version is raised.

**Content security policy.** The server sends one with the page (`PAGE_POLICY` in `server/src/app.ts`), and it allows only the site's own scripts, styles, fonts and images. An embedded map, analytics or a font service would be blocked. That is intended: nothing about participants reaches a third party through the page.

**Say nothing about decay.** Participant screens must not hint that a post has changed. See rule 5 in the [server's technical README](../server/README-TECHNICAL.md#rules-that-must-keep-holding).

## Design

Colours are CSS variables at the top of `styles.css`, with light and dark values. The font is Instrument Sans, bundled. The layout is phone-first: a bar along the bottom, which becomes a sidebar on wide screens. Icons are inline SVG in `components/Icon.tsx`.

## Known limits

- The feed does not refresh by itself; it reloads when opened.
- Location is typed in. The app never asks for the device's position.
- Accessibility was considered (labels, focus, contrast) but not audited or tested with a screen reader.
