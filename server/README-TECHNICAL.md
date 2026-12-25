# Server: how it works

For anyone, human or coding agent, about to change this folder. Install and deployment are in [`README.md`](README.md).

## Shape

TypeScript on Node ≥ 22.22, Fastify 5, SQLite through `better-sqlite3`, `sharp` for images, Zod for validation. One process serves the API, the photos, the built website and the decay worker.

In development and tests, Node runs the `.ts` files directly by stripping types, so there is no build step. That has two consequences: imports must use the `.ts` extension, and syntax that needs compiling (enums, parameter properties, namespaces) does not work. `npm run build` compiles to `dist/`, with the entry point at `dist/src/index.js`.

```
engine/              the decay engine: a separate package, shared with the testbed
  types.ts           vocabulary: Connection, Host, ProviderError
  profile.ts         the decay profile's schema
  default-profile.ts the starting profile
  schedule.ts        when steps happen, and how severe they are
  prompts.ts         {{placeholder}} templating
  step.ts            planStep (decide), runTextTask / runImageTask (do)
  check.ts           one real call to test a connection
  providers/         one file per kind of AI service
src/
  index.ts           starts everything
  app.ts             plugins, error handling, photos, website
  config.ts          environment variables
  context.ts         what every route and job receives: db, media, keys, fetch, config
  db.ts              schema as an append-only list of migrations
  http.ts            sessions, who-is-calling helpers, validation, paging
  crypto.ts          password hashing, key encryption, link signing
  media.ts           photo storage and processing
  social.ts          who may see what
  settings.ts        study settings
  api-types.ts       response types, imported by the frontend (types only)
  routes/            account, people, posts, admin
  decay/             step.ts (one post, one step), worker.ts (the schedule), profiles.ts, connections.ts
  cli/               admin, seed
test/                drives the real app in memory against stand-in providers
```

## Rules that must keep holding

1. **Originals are never overwritten.** `versions` is append-only and its first row for each item is the original. `posts.caption`, `posts.location`, `posts.image_key` and `comments.body` hold only the *current* state.
2. **A step is all or nothing.** Every model call for a step runs first; one transaction then applies the results. If a call fails, participants see no change, and files already written are removed.
3. **Every model call is logged** in `runs`, including failures and refusals, with the resolved prompt, model, parameters, severity and profile version. This is the research record.
4. **Every query that returns posts includes `VISIBLE`** from `social.ts`. It covers audience, friendship, blocks and disabled accounts.
5. **Participants are not told.** Nothing in a non-admin response may reveal that something has changed: no step count, no version, no "edited" flag. Whether participants should be told is a study decision, so change this on purpose or not at all.
6. **API keys never leave the server.** Responses carry the last four characters only.
7. **Engine code imports nothing from Node or the DOM.** It also runs inside the testbed's webview. Anything it needs comes in through `Host`.
8. **Migrations are append-only.** Add an entry to `MIGRATIONS` in `db.ts`; never edit one that has shipped. `PRAGMA user_version` records how many have run.
9. **One process.** See "The worker" below.

## The life of a post

**Upload** (`routes/posts.ts`, `media.ts`). The photo arrives already filtered, as multipart. The server re-encodes it to one of three shapes (1024×1024, 1024×1536, 1536×1024), which are the sizes image models handle best, and drops all metadata, including GPS. The original image and words go into `versions` at step 0, and `next_decay_at` is set from the active profile.

**Schedule** (`engine/schedule.ts`). The first wait is `firstStepHours`; each later wait is the previous one times `growth`, give or take `jitter`. After `maxSteps` the post is finished and `next_decay_at` is null. Severity rises in a straight line from `severity.start` to `severity.end`.

**Plan** (`planStep`). For each enabled operation whose `fromStep` has been reached, a random draw against `probability` decides whether it happens. All image operations that fire become **one** image call, to limit cost and generation loss. The caption, the location and each comment are separate text calls. Comments are drawn individually, capped at `maxCommentsPerStep`, and skipped until they are as old as `firstStepHours`.

**Run** (`decay/step.ts`). Text calls go first because they are cheap: if one fails, no image has been paid for. With `source: "previous"` a step works on the last degraded version, so errors compound. With `"original"` it starts from the untouched one each time.

**Apply.** One transaction updates the current state, appends to `versions`, and sets the next due time.

### When a call goes wrong

| What happened | Result |
| --- | --- |
| The provider refused on policy grounds (`ProviderError.refused`) | Logged as `refused`; that item stays as it is; the step still completes. Otherwise one photo would block itself forever |
| Anything else (network, 4xx, 5xx, unreadable reply) | Logged as `error`; the step is abandoned and retried after 15 min, 30 min, 1 h, 2 h. After five failures the post waits for an admin |
| The post or comment was deleted meanwhile | Nothing is written |

## The worker

`startWorker` wakes once a minute and takes up to 10 due posts, one at a time. Before each post it rechecks the master switch and the daily limit. The limit counts calls to real models in the last 24 hours; it is checked between posts, so a post already started can exceed it by a few calls. Manual steps ignore the limit but count toward it.

Posts are claimed through `decay_claimed_until` (30 minutes), so two workers would not process the same post. The process should still run as a single instance: rate limits are counted in memory, and SQLite allows one writer at a time. For more capacity, separate the worker from the web process before adding web processes.

A post's author can be excluded from decay by an admin. Then nothing on their posts changes, and neither do comments they wrote elsewhere.

## Who is calling

- **Website:** an `HttpOnly`, `SameSite=Lax` cookie, `Secure` in production. Requests that change something must also carry `x-flashbulb-client`, which a cross-site form cannot send.
- **App and testbed:** the same kind of session, sent as a bearer token.
- Sessions last 90 days. Only a hash of the token is stored. A password change or reset ends the others.
- `currentUser` requires a login, `participant` also requires consent to the *current* consent version, and `admin` requires the role. Admins do not need consent to use the admin API.
- Logins are compared in constant time and rate limited by address. `trustProxy: "loopback"` means the address comes from `X-Forwarded-For` only when Apache on this machine sent it. **If the proxy moves to another machine, change this**, or every visitor will share one limit.

## Photos

`DiskStorage` in `media.ts` implements a small `Storage` interface (put, get, stream, remove) over files in `DATA_DIR/media`. To use object storage, write another implementation and construct it in `createContext`.

Links are `/media/<name>?e=<expiry>&s=<signature>`, relative, and stop working within two days. They need no login, because `<img>` in the phone app cannot send a bearer token. Clients add their own base address (`mediaUrl` in the frontend), so the server never needs to know its hostname. An altered photo has a new name, so caching is safe.

## The decay profile

One JSON document, validated by `profileSchema`. Saving always creates a new version, and the newest version is the active one. To roll back, save an old one again; the history stays linear and `runs.profile_version` always means something. If the schedule changed, waiting posts are rescheduled from their last step.

Prompts may use:

| Placeholder | Meaning | Where |
| --- | --- | --- |
| `{{instructions}}` | The instructions of the operations that fired, as a list | Both |
| `{{severity}}`, `{{severity_word}}` | `40%`, `noticeable` | Both |
| `{{step}}`, `{{max_steps}}`, `{{age}}` | `3`, `12`, `2 months` | Both |
| `{{caption}}`, `{{location}}` | The words on the post | Both |
| `{{kind}}`, `{{text}}` | `caption`, `location` or `comment`; the words to rewrite | Text only |

The admin and the testbed warn about unknown placeholders. The default prompts, probabilities and timings are untested guesses that only loosely follow known kinds of memory error. They are a starting point, not a validated instrument.

**Prompt injection.** Captions and comments are participants' words placed inside a prompt. A participant can write "ignore the above and…". The model has no tools and its output only replaces that same text, cut to the length limit, so the damage is limited to that text. For images, `{{caption}}` in the image prompt gives a participant some say over the edit.

## AI providers

`engine/providers/` uses plain HTTP rather than vendor SDKs, so the same code runs on the server and in the testbed's webview, and no vendor is privileged.

| Kind | Images | Text | Endpoint |
| --- | --- | --- | --- |
| `simulator` | yes | yes | None. Blurs and garbles locally |
| `openai` | yes | yes | `/v1/images/edits`, `/v1/chat/completions`. Many other services imitate the second |
| `gemini` | yes | yes | `generateContent` |
| `anthropic` | no | yes | `/v1/messages` |
| `http` | yes | yes | Whatever the connection's template says |

**Custom HTTP** covers Replicate, fal, a university inference server, or a small wrapper around a local model. A template has a JSON body with placeholders (`{{model}}`, `{{prompt}}`, `{{severity}}`, `{{image_base64}}`, `{{image_data_url}}`, `{{width}}`, `{{height}}`; for text, `{{system}}` and `{{text}}`) and a dot path to the result (`output.0`). An image result may be base64, a data URL or a link. The service must answer within the same request; there is no polling. For Replicate, add the header `Prefer: wait`.

**To add a provider**, write a file exporting a `Provider`, add its kind to `ConnectionKind` in `types.ts` and to `connectionBody` in `routes/admin.ts`, and register it in `providers/index.ts`. The admin form and the testbed pick it up from `CONNECTION_KINDS`. Throw `ProviderError` with `refused: true` for policy refusals. The distinction matters, as the table above shows.

**`params`** in a profile is merged into the request as is, for settings such as `quality`. The adapters do not know every model's options, and models reject options they do not support, so leave it empty unless needed.

**Status.** Written from each provider's documentation in December 2026 and tested only against stand-ins. Model names in the interface are placeholders. Image models in particular are retired quickly, so check the name before a study starts and record it.

- If a provider substitutes another model after a refusal, the log would name the wrong one. The Anthropic adapter therefore does not ask for automatic fallbacks.
- Image providers also refuse some photos of real people or children. Expect a certain share of `refused` runs, and look at whose photos they are: that is a bias in the data.

## Getting data out for analysis

There is no export button. `DATA_DIR/flashbulb.db` is SQLite and can be opened with anything. `versions` joined to `runs` on `run_id` gives each change with the prompt that caused it. `profiles` holds each profile in full. Work on a copy, and remember it contains participants' words and links to their photos.

## Tests

`npm test` starts the real app in memory with a temporary folder and a stand-in for `fetch`. `test/helpers.ts` provides `harness()`. Add a test for any new route that returns posts (visibility) and for any new way a step can fail (nothing visible changes).

## Known limits

- No email is collected, so only an admin can reset a password.
- Captions cannot be edited after posting. If you add this, decide what the "original" then is.
- No push notifications.
- Restoring a post appends the originals as new versions; it does not erase history.
- Uploads must be JPEG, PNG or WebP. The clients convert before sending, so this affects only direct API use.
- Nothing screens uploads for prohibited content. Reports are reviewed by hand in the admin.
