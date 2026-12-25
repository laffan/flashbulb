# Website and admin

The website participants use in a browser, and the admin page you use to run the study. The phone app shows the same participant screens; it does not contain the admin page.

For how it works inside, see [`README-TECHNICAL.md`](README-TECHNICAL.md).

## Run it for development

The website needs the [server](../server/README.md) running. From the top of the repository:

```bash
npm install
```

```bash
npm run dev:server
```

```bash
npm run dev:web
```

Open <http://localhost:5173>. Changes to the code appear at once.

## Publish it

There is nothing separate to deploy. `npm run build` at the top of the repository writes the website to `frontend/dist`, and the server serves it from there. Build it once before the server first starts, because the server looks for it only then. After that, website-only changes need a rebuild but no restart.

## What participants can do

- **Home**: posts from friends, newest first
- **Explore**: posts shared with everyone, people to follow up with, and search by name
- **New post**: take or choose a photo, crop it, pick a filter and its strength, add a caption and a location, and share with friends or everyone
- **Activity**: friend requests, likes and comments
- **Profile and settings**: edit the profile, read the study information again, change the password, delete the account
- Like, comment, report a post or comment, and block someone

There is no video.

## What you can do in the admin

Log in with an admin account and open `/admin`. To create one, see step 3 of the [server's README](../server/README.md#put-it-on-a-droplet).

| Page | For |
| --- | --- |
| Overview | Turn scheduled decay on or off; numbers; recent failed or refused model calls |
| Decay profile | The schedule, strength, models, prompts and kinds of change. Every save is a new version; import and export as a file |
| Connections | AI providers and their keys. **Try it** makes one real request |
| Posts | Every post beside its original, with its full history. Degrade it now, pause it, restore it, delete it |
| People | Read reports. Exclude someone from decay, disable an account, reset a password, make someone an admin |
| Study | Scheduled decay on or off, daily limit on model calls, who can register, contact details, consent text |

The admin page shows participants' original photos and words. Give admin accounts only to people your protocol names.
