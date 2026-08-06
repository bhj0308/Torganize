# Torganize

AI-powered todo organizer. Type or speak anything — Claude sorts it into categories, resolves dates, plans out tasks, advises trips, and predicts what you'll need next.

## Known limitations

- **Voice on Android** is unverified on-device. The start/stop race and pointer
  capture bugs are fixed and unit tested, but nobody has held the mic on real
  hardware since.
- **Recurrence** covers `daily | weekly | monthly`, with weekly supporting any
  set of weekdays (`every weekday`, `every weekend`, `Mon + Wed`). Not modelled:
  end dates, "last Friday of the month", or "every 3rd Tuesday".

## Features

- **Auto-categorization** — every capture is classified by Claude into type (todo / event / note), category, due date, priority, and emoji
- **Voice capture** — native speech-to-text on iOS/Android, Web Speech API in the browser
- **AI planning** — "Plan it out" turns any todo into concrete steps, convertible into a checkable sub-task checklist
- **Trip adviser** — travel items get a day-by-day itinerary and packing list
- **Predictions** — recurring-pattern detection suggests items before you type them; the Timeline tab forecasts your day and tells you what to tackle first
- **Reminders** — items with due dates schedule local notifications on device
- **Store-ready** — Capacitor-wrapped for the App Store and Play Store; also installable as a PWA
- Search, undo-delete, item editing, haptics, automatic light/dark theme

## Architecture

```
client/   Vite + React app (the entire UI, also the native webview payload)
server/   Express + Anthropic SDK — Claude proxy (categorize / plan / trip / forecast / suggest)
ios/      Generated Xcode project (capacitor)
android/  Generated Android Studio project (capacitor)
```

The Claude API key lives **only on the server** — it is never shipped to devices. Without a key the server falls back to keyword heuristics, so the app still functions.

## Run locally (web)

```sh
npm install
cp .env.example .env       # then paste your key into .env
npm run dev                # server :8787 + vite :5173
```

Open http://localhost:5173. Without a key the app runs in free keyword-fallback mode.

## Cost

Defaults to **Claude Haiku 4.5** ($1 in / $5 out per million tokens), which keeps every
call well under one cent. Measured per call:

| Action | Typical cost |
|---|---|
| Categorize a new item | ~0.07¢ |
| Day forecast | ~0.13¢ |
| Pattern suggestions | ~0.16¢ |
| Plan a todo | ~0.2¢ |
| Trip itinerary | ~0.6¢ |

Heavy personal use (~20 captures/day) lands around **$0.30–0.60/month**. `max_tokens`
is capped per route so no single call can exceed ~1¢.

The server prints the real cost of every call as you use it, and `GET /api/health`
reports the running session total. To trade cost for quality on plans and itineraries,
set `MODEL_SMART=claude-sonnet-5` in `.env`.

## Run on your phone (live reload — recommended for development)

This puts the real app on your device with hot reload, and no hosting required:
the phone loads the UI from your Mac's Vite server, which proxies `/api` to the
local Express server. Phone and Mac must be on the same Wi-Fi.

```sh
npm run dev          # terminal 1 — leave running
npm run phone:ios    # terminal 2 (or phone:android)
```

Capacitor lists your connected devices/simulators — pick one and it builds, installs,
and launches. Edits to `client/src` refresh on the phone instantly.

**First run on a physical iPhone:** Xcode needs a signing team. Open `ios/App/App.xcodeproj`,
select the **App** target → *Signing & Capabilities* → set **Team** to your Apple ID
(free personal team is fine), then run again. On the phone, approve the developer
certificate under *Settings → General → VPN & Device Management*.

**First run on an Android phone:** enable *Settings → About phone → tap **Build number**
7 times*, then *Settings → System → Developer options → **USB debugging*** on. Plug in
via USB and tap **Allow** on the "Allow USB debugging?" prompt. Verify with
`npm run android:devices`.

### Toolchain

| Platform | Needs | Notes |
|---|---|---|
| iOS | Xcode | No CocoaPods — Capacitor 8 uses Swift Package Manager |
| Android | JDK **21** + Android SDK (platform 36, build-tools 36, platform-tools) | Android Studio optional; command-line tools are enough |

Android tooling is installed at `/usr/local/share/android-commandlinetools` and JDK 21 at
`/usr/local/opt/openjdk@21`. The npm scripts set `JAVA_HOME`/`ANDROID_HOME` themselves, so
your global Java stays untouched — Capacitor 8 requires JDK 21 and fails on 17 with
`invalid source release: 21`.

Build an APK without installing it: `npm run android:build`
(output: `android/app/build/outputs/apk/debug/app-debug.apk`).

## Build for the stores

```sh
npm run cap:ios       # builds web, syncs, opens Xcode
npm run cap:android   # builds web, syncs, opens Android Studio
```

Point these at a deployed server first (see below) — a store build can't reach your Mac.
Mic, speech, and notification permissions are already declared in `Info.plist` and
`AndroidManifest.xml`.

## Hosting the server

Any Node host works. The server is a single Express file with no database.

| Option | Free tier | Notes |
|---|---|---|
| Render | Yes, sleeps when idle | Simplest; ~30s cold start after idle |
| Fly.io | Small always-on allowance | No cold starts; needs `flyctl` |
| Railway | Trial credit, then paid | Easiest deploys |
| Cloudflare Workers | Generous, always free | Needs a small rewrite (Workers, not Node) |

Set `ANTHROPIC_API_KEY` as a secret in the host's dashboard — never commit it.
Also set `ALLOWED_ORIGINS` if you serve the web build from a custom domain.

Config for two hosts ships in the repo. Both build the client and serve it from
the same origin as the API, so one deploy gives you the browser app *and* the
endpoint the phone app talks to.

**Render** (no Docker needed) — `render.yaml`:
1. render.com → **New → Blueprint** → point at this repo
2. Set `ANTHROPIC_API_KEY` in the dashboard when prompted
3. Copy the resulting `https://….onrender.com` into the app's Server sheet

**Fly.io** (Docker) — `fly.toml` + `Dockerfile`:
```bash
fly launch --no-deploy          # keeps the committed fly.toml
fly secrets set ANTHROPIC_API_KEY=sk-ant-...
fly deploy
```

Env vars the server reads: `PORT` (hosts inject this; falls back to `API_PORT`,
then 8787), `SERVE_WEB_DIR` (path to the built client — omit to run API-only),
`ANTHROPIC_API_KEY`, `ALLOWED_ORIGINS`, `MODEL_FAST`, `MODEL_SMART`.

Verify a container locally before deploying:
```bash
docker build -t torganize .
docker run --rm -p 8787:8787 -e ANTHROPIC_API_KEY=sk-ant-... torganize
TEST_API_URL=http://localhost:8787 npm run test:api
```

## Tests

```bash
npm test        # pure logic, no network — filtering, store reducers, recurrence
npm run test:api    # end-to-end against a running server; makes real AI calls
```

`npm test` is fast and free. `npm run test:api` needs the server up
(`npm run dev`) and costs a few cents per run. Point it at any deployment with
`TEST_API_URL=https://… npm run test:api`.

## Pointing the app at a server (in-app, no rebuild)

The installed app has no server address compiled in. Tap the **AI badge** in the
top-right → enter a URL → **Test & save**. It verifies the connection and reports
whether the server has an API key, then remembers it.

- Same Wi-Fi as your Mac: `http://<your-mac-ip>:8787` (find it with `ipconfig getifaddr en0`)
- Deployed server: `https://your-server.example.com`
- Empty: fully offline — items still save and sync nowhere, they're just not AI-categorized

This means deploying or moving the server never requires rebuilding the APK.

## Installing the APK directly (no USB)

`npm run android:build` produces `android/app/build/outputs/apk/debug/app-debug.apk`
(~4 MB). Send that file to your phone (Drive, email, AirDrop-equivalent) and open it —
Android will ask you to allow installs from that source. This is how you get it onto a
phone without a cable, and how you'd share it with someone else for testing.

## Native builds and the API

A phone app can't reach `localhost` — deploy `server/` somewhere (Fly.io, Render, Railway, a VPS) with `ANTHROPIC_API_KEY` set, then build the client against it:

```sh
VITE_API_URL=https://your-server.example.com npm run cap:sync
```

For quick device testing on the same Wi-Fi, your machine's LAN IP works: `VITE_API_URL=http://192.168.x.x:8787`.

## Store submission notes

- **App ID**: `com.jay.torganize` (change in `capacitor.config.json` before first submit)
- Remove the `NSAppTransportSecurity` / `NSLocalNetworkUsageDescription` keys from
  `ios/App/App/Info.plist` once you're pointing at an HTTPS server — they exist only
  to permit plain-HTTP calls to a dev server on your LAN
- Remove `android:usesCleartextTraffic="true"` from `AndroidManifest.xml` for the same reason
- Replace the placeholder icon (`client/public/icon.svg`) with real app icons — `npx @capacitor/assets generate` automates iOS/Android icon + splash generation from a single 1024px source image
- iOS requires a privacy policy URL for apps using the microphone
- Android 13+ prompts for notification permission at runtime (already handled in-app)
