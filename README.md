# QUIZARD

Build quizzes for your friends. Teams answer from their phones and the quizmaster's view updates live.

Expo (React Native for iOS, Android and web) + Supabase (Postgres, Auth, Realtime). Architecture and stages are in [docs/PLAN.md](docs/PLAN.md).

> The app UI is available in Swedish and English. It follows the device language, and can be switched on the start screen.

## Getting started

### 1. Supabase project

1. Create a project on [supabase.com](https://supabase.com).
2. Go to **Authentication → Sign In / Providers** and turn on **Allow anonymous sign-ins**. Teams sign in anonymously.
3. *(Optional for development)* Turn off **Confirm email** for the Email provider, so you can sign in right after creating a quizmaster account.

### 2. Database

Apply the migrations in `supabase/migrations/`. There are two ways:

**Simplest:** open the **SQL Editor** in Supabase, paste the contents of each migration file in order and press *Run*.

**With the CLI** (recommended once there are more migrations):

```bash
npx supabase login
```

```bash
npx supabase link --project-ref <your-project-ref>
```

```bash
npx supabase db push
```

### 3. Environment variables

```bash
cp .env.example .env
```

Fill in the **Project URL** (`https://<project-ref>.supabase.co`) and the **publishable key** from **Project Settings → API Keys**. Never put the secret key or the database password in the app.

### 4. Run

```bash
npm run web
```

Or run `npx expo start` and open the app in a simulator or in Expo Go.

### Try the live flow

1. Sign in as quizmaster, create a quiz and press **Starta spel**. A join code appears.
2. Open the app on another device (or a private browser window), choose **Gå med i ett quiz** and enter the code and a team name.
3. The team appears instantly in the quizmaster's lobby. Teams can also scan the QR code in the lobby.
4. If a team (or the host or TV) reloads or closes the page, the start page offers to continue the running game.

### Big screen

1. In the lobby, press **Visa skärmkod** on the quizmaster's phone.
2. On a TV or laptop browser, open `<your web address>/tv` (or choose **Storskärm** on the start page) and enter the display code.
3. The TV shows the join code, live lock-ins, results and the scoreboard. The quizmaster controls and grades from the phone.

The big screen is laid out for 1280×720 and scaled to the window, so it looks the same on a 1080p TV browser as on a phone in landscape.

**Apple TV (AirPlay):** open QUIZARD on a second iPhone, iPad or Mac, choose **Storskärm**, enter the display code, then mirror that device to the Apple TV (Control Center → Screen Mirroring). In the app the big screen turns to landscape and keeps the device awake. Don't mirror the quizmaster's phone, since grading shows the teams' answers. A native "second screen" over AirPlay or Chromecast would need a development build and is not part of this.

To show the web address in the native app, set `EXPO_PUBLIC_WEB_URL` in `.env`. During development the TV can use `http://<your-computer's-ip>:8081/tv` on the same network.

## Deploy the web app (Vercel)

For a real quiz night, put the web app online. Then teams join from any Wi-Fi or mobile data by scanning the QR code, and no computer has to run `expo start`. The database already lives in Supabase, so only the web app is deployed.

`vercel.json` tells Vercel how to build:

- `npx expo export -p web` builds the app into `dist/`. The app is a single-page app (`"output": "single"` in `app.json`).
- The `rewrites` rule sends every path (`/join`, `/play/…`, `/tv`) to the app's `index.html`, so links and QR codes open the right screen instead of a 404.

Set it up once:

1. Sign in at [vercel.com](https://vercel.com) with GitHub.
2. Choose **Add New → Project** and import this repository. Keep the framework preset at **Other**; `vercel.json` sets the build command and output folder.
3. Under **Environment Variables**, add the same two values as in `.env`:
   - `EXPO_PUBLIC_SUPABASE_URL`
   - `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (never the secret key)

   They are baked into the JavaScript when the app is built, so redeploy after changing them.
4. Press **Deploy**. You get an address like `https://<project>.vercel.app`. Every push to `main` deploys again automatically.
5. Optional: in Supabase, set **Authentication → URL Configuration → Site URL** to that address, so links in emails (e.g. password recovery) open the live app.

Check it before the quiz night:

- Open `https://<project>.vercel.app/tv` directly. The pairing screen should show, not a 404.
- On a phone on mobile data, open a lobby's QR code and join as a team.

### Install on the home screen

The web app is installable: it opens full screen with the QUIZARD icon, like a native app, without an app store.

- **iPhone (Safari):** Share → **Add to Home Screen**.
- **Android (Chrome):** menu → **Install app** (or **Add to Home screen**).

The files live in `public/`, which `expo export` copies into `dist/`:

- `index.html`: Expo's HTML template (`npx expo customize public/index.html`) with the manifest link, the iPhone icon and the theme color added to `<head>`.
- `manifest.json`: name, colors, `"display": "standalone"` and the icons.
- `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` (180 px): scaled from `assets/images/icon.png` with macOS `sips`, e.g. `sips -z 192 192 assets/images/icon.png --out public/icon-192.png`.

There is no service worker, so the app needs a connection, which a live quiz needs anyway.

## Checks

```bash
npm run test:db
```

Applies the migrations to an in-memory Postgres (PGlite) and tests the row level security rules. For example, it checks that teams cannot read the answer key early, see upcoming questions or set their own points.

```bash
npm run typecheck
```

```bash
npm run lint
```

All three run in CI on every pull request.

## Keeping Supabase awake

Free Supabase projects are paused after about a week without database activity. The workflow `.github/workflows/keep-alive.yml` calls the `ping()` database function every third day, which writes one timestamp to the `heartbeat` table.

It needs two repository secrets (**Settings → Secrets and variables → Actions**), the same values as in `.env`:

- `SUPABASE_URL`: the Project URL
- `SUPABASE_PUBLISHABLE_KEY`: the publishable key (never the secret key)

To check it, open the **Actions** tab, choose **Keep Supabase awake** and press **Run workflow**. If a run fails, GitHub emails you. GitHub turns scheduled workflows off after 60 days without commits in a public repo and emails a warning before that; re-enable it in the Actions tab.

## Workflow

- `main` always works. All work happens on short-lived branches (`feat/…`, `fix/…`, `chore/…`) merged through pull requests.
- Link the issue in the PR description (`Closes #12`). The PR template lists what to fill in.
- Database changes go in a **new** migration file. Never edit a migration that has already been applied.

## App icon

The icon, Android adaptive layers, splash mark and favicon are generated by `scripts/generate-icons.py` from the "Q" in Orbitron Black, the same font as the in-app logo. It needs `fonttools` (`pip install fonttools`); see the docstring for the `rsvg-convert` step.

## Translations

UI strings live in `src/i18n/`: `sv.ts` is the source of truth and every other language (`en.ts`) is typed against it, so a missing string is a type error. Components read strings with `useT()`; code outside React (e.g. `friendlyError`) uses `strings()`. To add a language, add a file typed as `Strings` and register it in `src/i18n/index.ts`.

## Structure

```
src/app/                       Screens (Expo Router: every file is a route)
  index.tsx                    Start: join / quizmaster
  join.tsx                     Team: code + team name
  play/[sessionId].tsx         Team view
  login.tsx                    Quizmaster sign-in
  host/                        Quizmaster screens (sign-in required)
src/hooks/use-session-live.ts  Realtime subscription for session + teams
src/lib/supabase.ts            Supabase client
supabase/migrations/           Database schema + RLS
supabase/tests/                RLS tests
```
