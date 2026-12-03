# Cecil's Report Builder v2

Property condition assessments from walk-through to verified fix, for Cecil Ingram Properties LLC.

Cecil walks a property with a voice memo and photos; the app drafts the report; he reviews and issues it. The client then assigns each action item to a facility and a person, the facility updates it from a phone, and Cecil verifies the fix at the next visit.

- **Spec:** [`docs/spec.md`](docs/spec.md): requirements, data model, milestones, decisions log, open questions
- **Build plan:** [`docs/plan.md`](docs/plan.md): architecture, data model, milestone steps
- **Putting it on Render:** [`docs/deploy-render.md`](docs/deploy-render.md), step by step
- **Instructions for Claude Code:** [`CLAUDE.md`](CLAUDE.md)
- **Design choices made during the build:** [`docs/decisions.md`](docs/decisions.md)
- **Meeting notes with Cecil:** [`docs/meetings/`](docs/meetings/)
- **v1 (reference):** [`mgmegg-commits/cecil-report-app`](https://github.com/mgmegg-commits/cecil-report-app)

## What it does now

The core, on Express and SQLite, deployable to Render. The action tracker (follow-up on action items) comes next.

- **Sign-in:** one username and password (`APP_USERNAME`, `APP_PASSWORD`). The username is remembered on each device.
- **Assessments:** v1's own screens, served exactly as built from a pinned v1 commit: templates, sections, ratings, standard sentences, the Details page, the walk-through and drafting, photo markup and v1's PDF. Create, edit and list.
- **Upload a walk-through** (v1's screen): one or more voice memos (a second one after lunch is fine), the photos, and **Notes for the draft**. Each recording gets its own start time and timeline; each photo is matched to the recording it was taken during, and photos taken between recordings become overview photos. The server drafts with Claude: the notes are instructions it follows, and it can leave out photos the notes describe (they're set to Exclude, kept in the app). The notes can be changed on the Findings tab before a re-draft.
- **Every main section is in the report:** one the walk didn't touch prints "No structural issues were observed or reported." (and the like); the summary box shows it as its placeholder.
- **Photos:** uploaded to the server and attached to findings (one finding, many photos). Deleting hides a photo; the file is never removed.
- **Issuing:** issuing a revision freezes it (the server refuses changes until a revision is started) and saves its PDF, made with v1's own PDF code.
- **PDFs & backup** (button on the home page): every issued revision with its PDF; **Download a full backup** (one `.tar` with every report, photo and PDF); **Import** v1's backup file or a v2 backup.
- **`/health`** answers OK when the app and its database work.

## Put it on Render

Follow [`docs/deploy-render.md`](docs/deploy-render.md). In short: Render → New → Blueprint → this repository; paste `APP_USERNAME`, `APP_PASSWORD`, `SESSION_SECRET` and `ANTHROPIC_API_KEY`; deploy. `render.yaml` sets up the rest (Starter plan, a 10 GB disk at `/var/data`, health check `/health`).

## Try it on a Mac

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/), open and running. In Terminal, in this folder:

```bash
./start.sh
```

The first time takes a few minutes. When it's ready it prints the username, password and addresses:

- **Username and password:** in `.env` as `APP_USERNAME` (default `cecil`) and `APP_PASSWORD` (made up the first time). Change them there and run `./start.sh` again.
- **On the Mac:** http://localhost:8080
- **On an iPad or iPhone** on the same Wi-Fi: `https://<your Mac's name>.local:8443`, after the set-up page `http://<your Mac's name>.local:8081` once per device (it walks you through trusting the Mac's certificate).
- **Test data:** tick **Show testing tools** on the home page, then make a test report: it comes with photos.

To stop it (your test data is kept):

```bash
./stop.sh
```

To wipe the test data and start from scratch, stop it and run `docker compose down -v`. To try drafting, put your own Anthropic API key in `.env` as `ANTHROPIC_API_KEY` and run `./start.sh` again. This copy is for test data only; never put real reports or photos in it.

## Working on the code

Needs Node.js 22 (see `.nvmrc`). No database server: SQLite is built into Node.

```bash
npm ci
```

```bash
npm run test:all
```

| Command | What it does |
| --- | --- |
| `npm run build` | Builds `packages/core` and `apps/server` (TypeScript) |
| `npm start` | Starts the built server (needs `APP_USERNAME`, `APP_PASSWORD`, `SESSION_SECRET`) |
| `npm run check` | Type-checks everything, tests included |
| `npm run lint` | ESLint |
| `npm test` | Unit and server tests (Vitest); each test gets its own data folder |
| `npm run test:v1-server` | v1's own server tests (`tests/v1-server`), run against v2's server, and v1's walk-through tests (several memos, photo matching, notes for the draft), run on the v1 code the page is built from |
| `npm run test:e2e` | Builds, then browser tests at iPhone, iPad and desktop sizes in Chromium and WebKit (Playwright). `PW_BROWSERS=chromium` runs Chromium only. The test server answers drafts with a stand-in for Claude (`tests/e2e/serve.ts`) |
| `./scripts/smoke-stack.sh` | Starts the Docker copy with `./start.sh` in a temporary folder, checks every address, and removes it |
| `npm run dev:server` | The server with reload |

CI (`.github/workflows/ci.yml`) runs lint, types, unit tests, v1's server tests, browser tests in both engines, and the Docker stack check on every pull request.

### v1's screens and PDF code

v1's front end is built from a pinned commit of [`mgmegg-commits/cecil-report-app`](https://github.com/mgmegg-commits/cecil-report-app) into `apps/v1-web/`: the page (`index.html`) and v1's PDF code on its own (`v1-pdf.js`, from `scripts/v1-pdf-entry.js`). `apps/v1-web/VERSION.json` records the commit and both files' checksums; the server refuses to start if they don't match. Don't edit them by hand. To move to a newer v1:

```bash
./scripts/refresh-v1.sh <commit>
```

It also refreshes v1's server and walk-through tests in `tests/v1-server`. Run `npm run test:all` afterwards. If the new v1 saves a new report schema, port its step to `packages/core` first: a test compares v2's steps with the pinned v1's own.

The server adds one script to v1's page (`apps/server/public/v1-extras.js`): the Username box on the sign-in screen, the **PDFs & backup** button, and saving the PDF when a report is issued.

### Layout

| Folder | What's in it |
| --- | --- |
| `packages/core` | Pure code: v1's model, migrations, drafting and spelling prompts |
| `apps/server` | Express server: sign-in, v1's API, issuing, backup and import; SQL migrations in `apps/server/migrations`; the app's own scripts and page in `apps/server/public` |
| `apps/v1-web` | v1's built page and PDF code at a pinned commit (see above) |
| `tests/v1-server` | v1's own server tests, with a small adapter that starts v2's server instead |
| `tests/fixtures` | Test data only (see its README) |
| `tests/e2e` | Playwright browser tests |
| `deploy/caddy` | HTTPS for the copy on a Mac |

### Settings (environment variables)

| Variable | Needed | What it does |
| --- | --- | --- |
| `APP_USERNAME`, `APP_PASSWORD` | yes | The one sign-in. Capitals in the username don't matter |
| `SESSION_SECRET` | yes | At least 16 characters (32 or more recommended); signs the sign-in cookie. Changing it signs everyone out |
| `DATA_DIR` | no | Where the database (`reports.sqlite`) and every photo and PDF (`files/`) are kept. Default `data`; `/var/data` on Render, `/data` in Docker. Files are never deleted |
| `SECURE_COOKIES` | no | `1` when the app is reached over HTTPS only (Render) |
| `ANTHROPIC_API_KEY` | no | For drafting and the spelling check |
| `DRAFT_MODEL`, `TRAINING_EXAMPLES` | no | The drafting model, and how many of Cecil's past reports go in the prompt (default 3) |
| `APP_ENV` | no | `production` (default) or `development`; only shown in the log |
| `PORT`, `HOST` | no | Default `3000`, `0.0.0.0` (Render sets `PORT`) |
| `LOG_LEVEL` | no | `silent`, `error`, `warn`, `info` (default) or `debug` |

### Stored shapes and their versions

| What | Version kept in | Migrations and their tests |
| --- | --- | --- |
| The database | `schema_migrations` | Numbered SQL files in `apps/server/migrations`, applied in order when the app starts, never edited once merged. The app refuses to start against a database changed by a newer version of itself. One test per migration with data in place (`apps/server/test/migrate.test.ts`) |
| Reports | each report's `schema` | v1's steps 1 to 7 in `packages/core` (`migrations.test.ts`, checked against the pinned v1's own function), and v2's step 8, which is never applied to a stored report. Reports are stored exactly as v1's page sends them (schema 7 since Dec 3, 2026; 7 adds a walk-through's recordings and notes). v1's backup file brings older ones up to 7, never past it; v2's own backup restores them exactly as saved |
| Transcripts | each transcript's `schema` | `packages/core`. Remarks saved before several recordings have no `recording`, which counts as recording 1 |
| Backup files | `backupVersion` in `backup.json` (v1's backup file counts as 0) | `readBackup()` in `apps/server/src/backup.ts`; a committed fixture per version (`apps/server/test/backup.test.ts`) |
