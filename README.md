# Flashbulb

A photo-sharing app whose photos, captions, locations and comments change over time, the way a person's memories do. It is a research and art project about what happens when digital mementos degrade as their owners do.

People use it like Instagram: take or choose a photo, add a filter, write a caption, share it with friends, comment, explore. Behind that, a schedule decides when each post is next "misremembered", and an AI model makes a small change to it. Objects go missing, faces drift, wording slips. The original is always kept on the server, out of participants' sight.

## What is here

| Folder | What it is | Who uses it |
| --- | --- | --- |
| [`server/`](server/README.md) | The API, the database, the photos, and the decay engine | Runs on your server |
| [`frontend/`](frontend/README.md) | The website and the admin page (`/admin`) | Participants; you |
| [`app/`](app/README.md) | The iOS and Android app (Tauri) | Participants |
| [`testbed/`](testbed/README.md) | A macOS app for trying prompts and connections (Tauri) | You |

Each folder has a `README.md` (install and use) and a `README-TECHNICAL.md` (how it works, for whoever changes the code, human or otherwise).

```
 phone app ─┐                      ┌─ database and photos (one folder)
            ├─ https ─ server ─────┤
 website ───┘                      └─ decay engine ── AI provider of your choice
                                            │
 testbed ───────── the same decay engine ───┘
```

The testbed runs the same engine code as the server, so a prompt behaves the same way in both places.

## Try it on your computer

You need [Node.js](https://nodejs.org) 22.22 or later.

```bash
npm install
```

```bash
npm run seed
```

`seed` fills an empty development database with made-up people and drawn pictures. Then start the server and the website, each in its own terminal:

```bash
npm run dev:server
```

```bash
npm run dev:web
```

Open <http://localhost:5173> and log in as `theo`, or as `admin` to see the admin page. Every demo password is `flashbulb-demo`.

No AI account is needed yet. The starting decay profile uses a built-in **simulator** that blurs, fades and garbles without any model. To see it work, open **Admin → Posts**, choose a post and press **Degrade one step now**.

## From prompt to participant

1. In the **testbed**, add a connection to an AI provider and refine the decay profile on test pictures.
2. Send the connection and the profile to the server from the testbed, or export the profile and import it under **Admin → Decay profile**.
3. In **Admin → Posts**, degrade a post by hand and look at the result.
4. In **Admin → Study**, turn on scheduled decay. **It is off until you do this.**

A **decay profile** is one JSON document holding the schedule, the strength, the model names and the prompts. Every saved version is kept, and every model call is logged with the version that caused it.

## Before real people use it

The code provides mechanisms. These decisions are yours, and most of them belong in an IRB protocol:

- **Consent wording.** The text in **Admin → Study** is a placeholder, marked as one. Raising the consent version makes everyone agree again.
- **Photos go to a third party** once you configure a real AI connection. Check that provider's retention and training terms, and name the provider in the consent text. A model you host yourself avoids this (see "Custom HTTP" in [`server/README-TECHNICAL.md`](server/README-TECHNICAL.md)).
- **People in the photos who never agreed.** Participants will post friends, relatives and children. The app asks them not to post people who would mind; it cannot check.
- **Words changed under someone's name.** A degraded comment still appears as written by its author. The consent text says so, but other readers are not told when it happens.
- **Deletion is real.** Deleting a post or an account removes the originals and every altered version. Backups you made earlier still hold them, so decide how long to keep backups.
- **You can see everything**, including originals. So can anyone with an admin account or access to the server.
- **Contact details.** Fill in the contact field in **Admin → Study**. Participants need it when they forget a password, because no email address is collected.

## What has and has not been tested

Tested: the automated tests, the website and admin in a desktop and a phone-sized browser, the app's interface in a phone-sized browser, a signed Android build, the testbed running as a native app on Linux, and a full deployment with PM2 behind Apache on one machine.

Not tested, because it needs hardware or accounts that were not available when this was written:

- **Any real AI provider.** The adapters follow each provider's current documentation and were tested against stand-ins. Use **Try it** on a connection first.
- **iOS**, in any form. The Xcode project has to be generated on a Mac.
- **The app on a physical Android phone.**
- **The testbed on macOS**: the Keychain, the file dialogs and the packaged app.

## Commands

| Command | Does |
| --- | --- |
| `npm test` | Runs all tests |
| `npm run typecheck` | Checks types in every folder |
| `npm run build` | Builds the server and the website |
| `npm run build:all` | Also builds the interfaces of the phone app and the testbed |
| `npm run admin -- <username>` | Creates an admin, or makes an existing account one |
