# Putting Cecil's Report Builder on Render

This puts the app on the internet at its own private address, so Cecil can use it from his iPhone, iPad and desktop. It takes about 20 minutes the first time. You don't need to know any code.

**What you get:** one web service on Render's Starter plan, with a 10 GB disk that keeps the database, every photo and every issued PDF. Render takes care of HTTPS (the padlock) for you.

**What it costs:** Render shows the monthly price before you confirm: the Starter plan plus a small charge per GB of disk. Render needs a payment card on file.

## Before you start

You need:

1. **A GitHub account** that can see `mgmegg-commits/property-assessment-app`.
2. **The latest code on `main`**: the pull request for this build merged.
3. **Four settings**, ready to paste. Keep them in your password manager; never email them or put them in the code.

| Setting | What to put | How to make it |
| --- | --- | --- |
| `APP_USERNAME` | The username Cecil signs in with, e.g. `cecil` | Pick one. Capitals don't matter when signing in. |
| `APP_PASSWORD` | A strong password | Let your password manager make one (at least 16 characters). Cecil will save it on his iPad and iPhone once. |
| `SESSION_SECRET` | A long random string, at least 32 characters | Let your password manager make one (letters and digits, 40 characters), or on a Mac open Terminal and run `openssl rand -hex 32`. Nobody ever types this. |
| `ANTHROPIC_API_KEY` | The Claude API key used for drafting | From console.anthropic.com → API keys. Optional: without it everything works except drafting, which says no key is set. |

## 1. Sign in to Render

1. Go to **https://dashboard.render.com** and sign in. **Sign in with GitHub** is easiest.
2. If Render asks to connect GitHub, allow it to see the `property-assessment-app` repository (choosing only that repository is fine).

## 2. Create the app from the Blueprint

The repository has a file called `render.yaml` that describes everything: the web service, the disk and the settings. Render calls this a **Blueprint**.

1. In Render, click **New** (top right), then **Blueprint**.
2. Choose the **property-assessment-app** repository. If you're asked for a branch, choose **main**.
3. Give the Blueprint a name, e.g. `Cecil's Report Builder`.
4. Render shows what it will create: a web service called **cecils-report-builder** (Starter plan, Ohio) with a disk called **data** (10 GB, at `/var/data`).
5. Render asks for the four settings above. Paste each one.
   - If you don't have the Anthropic key yet and Render won't accept an empty box, add it later instead (step 6).
6. Click **Deploy Blueprint** (Render may call it **Apply**).

Don't change `DATA_DIR` (it must stay `/var/data`): only what's on the disk survives a restart.

## 3. Wait for it to start

1. Click the **cecils-report-builder** service. The **Events** or **Logs** tab shows progress. The first build takes about 3–5 minutes.
2. It's ready when the status says **Live** and the logs show `Listening on 0.0.0.0:10000` (the number may differ).
3. Your address is at the top of the service page, something like `https://cecils-report-builder.onrender.com`. Render may add letters to the name if it's taken.

**Check:** open your address followed by `/health`, e.g. `https://cecils-report-builder.onrender.com/health`. It should say **OK**.

## 4. Try it

On a desktop:

1. Open your address. You'll see the sign-in screen with **Username** and **Password**.
2. Sign in with `APP_USERNAME` and `APP_PASSWORD`.
3. Make a test report: tick **Show testing tools** at the bottom of the home page, then tap **New test assessment, every section filled** in the Testing tools bar. It makes a full report with photos, named TEST.
4. It opens on its **Review** tab. Tap **Issue revision 0**. A bar at the bottom says the PDF is being saved, then **Its PDF is saved**.
5. Go back to the home page and tap **PDFs & backup**. The report is listed with **Download PDF**.

On Cecil's iPad and iPhone:

1. Open the address in **Safari** and sign in. Safari offers to save the password; say yes.
2. Tap the **Share** button, then **Add to Home Screen**, so the app has its own icon.

You can delete the test report afterwards: open it, go to its **Details** tab, and use **Delete assessment** at the bottom. Deleting hides a report (it also leaves **PDFs & backup**); nothing is ever really removed.

## 5. Look after it

**Updates.** Every time a change is merged into `main`, Render builds and starts the new version on its own. Because the app has a disk, it's unavailable for about a minute while the new version starts. Merge changes when Cecil isn't in the middle of a visit.

**Backups.** Two kinds, and it's worth having both:
- **Render's disk snapshots.** Render snapshots the disk every day. To see them, or to go back to one: the service → **Disks** → **Snapshots**.
- **A backup file you keep.** In the app: **PDFs & backup** → **Download a full backup**. It's one `.tar` file with every report, photo and PDF. Do this once a month and keep it somewhere other than Render (an external drive, or a cloud folder you trust). The same page's **Import** loads it into a new copy if ever needed.

**Disk space.** Photos take most of the space, about 0.5–1 GB per visit with full-size photos, so **10 GB holds roughly 10 to 20 visits**. Check the disk on the service's **Disks** page. To make it bigger: **Disks** → change the size → **Save**. A disk can grow but never shrink. If the disk fills up, saving photos fails, so grow it before it's full.

## 6. Change a setting later

1. In Render, open the **cecils-report-builder** service → **Environment**.
2. Edit the value (e.g. add `ANTHROPIC_API_KEY`, or change `APP_PASSWORD`).
3. Click **Save, rebuild, and deploy** (or **Save changes**). The app restarts within a few minutes.

Changing `APP_USERNAME` or `SESSION_SECRET` signs everyone out. Changing `APP_PASSWORD` doesn't sign out devices that are already signed in; to sign everyone out, change `SESSION_SECRET` as well.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| The deploy fails and the logs say `Couldn't start: Set APP_USERNAME…` (or `APP_PASSWORD`, `SESSION_SECRET`) | That setting is missing or empty. Add it under **Environment** (step 6). |
| `SESSION_SECRET must be at least 16 characters` | Make a longer one (step "Before you start"). |
| The deploy fails during **Build** | Open **Logs**, copy the last 30 lines and send them to the developer. Nothing is lost: the previous version keeps running if there was one. |
| The address says **Service Unavailable** for a minute after a merge | A new version is starting. Wait a minute and reload. |
| "That username or password isn't right" | Check `APP_USERNAME` and `APP_PASSWORD` under **Environment**. After 10 wrong tries in a minute, wait a minute. |
| Drafting says the API key is missing or invalid | Add or fix `ANTHROPIC_API_KEY` under **Environment**. |
| A report was issued but its PDF wasn't saved (the iPad went to sleep, say) | **PDFs & backup** → **Make the PDF** next to it. |

## For the developer

- `render.yaml` at the top of the repository is the Blueprint: Node (version from `.nvmrc`), `npm ci --include=dev && npm run build`, then `npm start`; health check `/health`; disk `data` at `/var/data`; `DATA_DIR=/var/data`, `SECURE_COOKIES=1`; the four secrets `sync: false`.
- Everything the app keeps is under `DATA_DIR`: `reports.sqlite` (with `-wal` and `-shm` files next to it) and `files/<id>`. Database changes are numbered files in `apps/server/migrations`, applied when the app starts.
- A disk can't be shared, so the service runs as one instance. Don't add instances or turn on autoscaling.
- The region (Ohio) is chosen once when the service is created and can't be changed afterwards.
