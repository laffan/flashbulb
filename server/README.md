# Server

The API, the database, the photos and the scheduled decay. It also serves the website from [`../frontend`](../frontend/README.md). It is one Node process with no other services to install: the database is a SQLite file and photos are ordinary files, all in one folder.

For how it works inside, see [`README-TECHNICAL.md`](README-TECHNICAL.md).

## Run it for development

From the top of the repository:

```bash
npm install
```

```bash
npm run seed
```

```bash
npm run dev:server
```

The API is at <http://localhost:4100>. Data goes in `server/data/`; delete that folder to start again.

## Put it on a droplet

These steps assume Ubuntu with Apache and PM2 already running, a domain name pointing at the droplet, and Node.js 22.22 or later (`node --version`).

**1. Get the code and build it.** The options install only what the server and website need, not the phone app's or testbed's tools.

```bash
git clone https://github.com/laffan/flashbulb.git && cd flashbulb
```

```bash
npm ci -w server -w server/engine -w frontend
```

```bash
npm run build
```

**2. Create the settings file.**

```bash
cp server/.env.example server/.env && chmod 600 server/.env
```

```bash
openssl rand -hex 32
```

Paste the second command's output after `APP_SECRET=` in `server/.env`. Keep a copy somewhere safe: it encrypts the API keys you will enter, and they cannot be read without it. If another project already uses port 4100, change `PORT` here and in the Apache file below.

**3. Create your admin account.**

```bash
npm run admin -- yourname
```

**4. Start it with PM2.**

```bash
pm2 start server/ecosystem.config.cjs && pm2 save
```

If PM2 does not already start on boot, run `pm2 startup` and follow what it prints.

**5. Put Apache in front.**

```bash
sudo cp server/deploy/apache-flashbulb.conf /etc/apache2/sites-available/flashbulb.conf
```

Change `ServerName` in that file to your domain, then:

```bash
sudo a2enmod proxy proxy_http headers && sudo a2ensite flashbulb && sudo apachectl configtest && sudo systemctl reload apache2
```

**6. Turn on https.** This is required: in production, browsers send the login cookie only over https, and the phone app refuses plain http.

```bash
sudo certbot --apache -d flashbulb.example.org
```

Open your domain and log in. The admin page is at `/admin`.

## Set up the study

In the admin page:

1. **Study**: write the consent text and contact details, and choose who can register (anyone, people with a code, or nobody).
2. **Connections**: add an AI provider and its API key, then save it and use **Try it**. Each try is a real request and may cost money.
3. **Decay profile**: point the profile at that connection and adjust the prompts. The [testbed](../testbed/README.md) is a better place to experiment.
4. **Posts**: degrade one post by hand and check it.
5. **Study** again: set the daily limit on model calls, then turn on scheduled decay.

## Update

```bash
git pull && npm ci -w server -w server/engine -w frontend && npm run build && pm2 restart flashbulb
```

Database changes are applied when the server starts. Take a backup first.

## Back up

Everything is in `server/data/`, plus `APP_SECRET` in `server/.env`. Stop the server for the few seconds this takes, so the copy is consistent:

```bash
pm2 stop flashbulb && tar czf ~/flashbulb-$(date +%F).tar.gz -C server data; pm2 start flashbulb
```

The archive holds participants' photos, including originals. Store it accordingly, and keep the secret somewhere else.

## Move to another machine

1. Make a backup as above and stop the old server.
2. Do steps 1 and 2 on the new machine, using the **same** `APP_SECRET`.
3. Unpack the archive into `server/`, then continue from step 4.

Nothing in the data refers to the old machine or its domain name. If the domain changes, the phone app has to be rebuilt with the new address. Neither PM2 nor Apache is essential: anything that keeps `node dist/src/index.js` running in this folder, with an https proxy in front, will do.

## Settings

`server/.env` is described line by line in [`.env.example`](.env.example).

## If something goes wrong

| What you see | What to check |
| --- | --- |
| Apache says "Service Unavailable" | `pm2 logs flashbulb`; the port in `.env` and the Apache file must match |
| Logging in seems to work, then you are logged out | You are on http. Finish step 6 |
| `APP_SECRET must be set` | Step 2 |
| Posts do not degrade | **Admin → Study**: scheduled decay on, daily limit not reached. **Admin → Posts**: not paused, no repeated failures |
| "The API key … cannot be read" | `APP_SECRET` differs from the one used when the key was saved. Enter the key again |
| Someone forgot their password | **Admin → People → Reset password** |
