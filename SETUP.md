# HRMS — Setup Guide

Everything needed to get this repo running on a **new machine**: backend API,
database, the Expo mobile app, and the candidate onboarding portal.

Work through the phases in order. Each ends with a **✅ Verify** step — don't move
on until it passes. [Troubleshooting](#troubleshooting) at the end lists every
failure actually hit while bootstrapping this project.

Related docs: [DEPLOYMENT.md](DEPLOYMENT.md) for shipping to production,
[CANDIDATE_PORTAL.md](CANDIDATE_PORTAL.md) for the candidate portal API contract.

---

## 0. What this is

| Layer | Tech |
|---|---|
| Mobile app | **Expo SDK 57** + React Native 0.86 + TypeScript (`apps/mobile`) |
| Backend API | NestJS + TypeScript (`apps/backend`), prefix `/api/v1`, port `3000` |
| Database | PostgreSQL via TypeORM (Supabase, or local Docker) |
| Cache | Redis (optional — falls back to in-memory) |
| File storage | Supabase Storage, bucket `hrms-files` |
| Email | Nodemailer (Gmail App Password or SMTP); logs to console when unset |
| Push | Expo push (`expo-notifications`) — needs a dev build, not Expo Go |
| Candidate portal | Separate front end (Vercel); this repo serves only the API |
| Repo layout | **npm workspaces monorepo** — deps hoist to the **root** `node_modules` |

---

## 1. Constraints — read before doing anything

These each cost real hours. Honour them up front.

1. **Clone to a SHORT path. Never inside OneDrive or a deep folder.**
   The Android C++/NDK build mirrors absolute paths per object file and breaks past
   the Windows 260-char limit. `LongPathsEnabled` does **not** help — the NDK's
   bundled `ninja` ignores it.
   ✅ `C:\HRMS` · ❌ `C:\Users\you\OneDrive\Desktop\...\HRMS`

2. **Use JDK 17.** Not 21, not 25. Only needed if you build the native Android app.

3. **Always `npm install` from the repo ROOT.** This is an npm workspace; installing
   inside `apps/mobile` produces a nested, broken dependency tree.

4. **`react-native` is intentionally in the root `package.json`.** It looks
   redundant. It forces npm to hoist React Native to the root `node_modules`;
   without it npm nests it under `apps/mobile/node_modules` while hoisting
   `jest-expo`, and **every mobile test fails at config load**. Don't "clean it up".

5. **`apps/mobile/android` and `ios` are NOT in the repo.** They are generated from
   `app.json` by `expo prebuild` and are gitignored. Edit `app.json` — never the
   generated native files, which get overwritten.

6. **Secrets live in `apps/backend/.env`**, which is gitignored and therefore
   **absent on a fresh clone**. Copy `.env.example` and fill it in. Never commit it.
   Never put the Supabase `service_role` key in the mobile app.

7. **iOS requires a Mac.** On Windows/Linux, use Android.

---

## 2. Prerequisites

| Tool | Version | Needed for |
|---|---|---|
| **Node.js** | 22 LTS (≥ 22.11) | everything |
| **Git** | any recent | everything |
| **JDK** | **17** (Temurin) | native Android build only |
| **Android SDK** | via Android Studio | emulator / native build only |
| **Docker Desktop** | any recent | local Postgres + Redis (skip if using Supabase) |

> **Make sure `node` is on your PATH.** `node --version` must work in a fresh
> terminal. If Node is installed but unavailable, add its folder to PATH — otherwise
> every `npm` command below fails with "not recognized".

Android SDK packages (SDK Manager): `platform-tools`, `build-tools;36.0.0`,
`platforms;android-36`, plus a system image to run.

**✅ Verify:** `node --version` (v22.x) and `npm --version` both print.

---

## 3. Clone and install

```bash
git clone https://github.com/adithya11sci/HRMS.git C:/HRMS
cd C:/HRMS
npm install          # from the ROOT — installs backend + mobile together
```

**✅ Verify:** `node -e "require('@react-native/jest-preset');console.log('ok')"`
prints `ok`. If it throws `Cannot find module 'react-native'`, the hoist in
constraint #4 didn't take — see [Troubleshooting](#troubleshooting).

---

## 4. Database

Pick **one**.

### Option A — Supabase (what this project uses)

In the Supabase dashboard: **Project → Connect → ORMs/URI**, and create a Storage
bucket named `hrms-files`.

You need two connection strings — same host, different ports:

| Var | Port | Purpose |
|---|---|---|
| `DATABASE_URL` | `6543` | transaction pooler (pgbouncer) — runtime app queries |
| `DIRECT_URL` | `5432` | session pooler — migrations and seeding (DDL) |

Migrations must not run through pgbouncer, which is why both exist.

### Option B — local Postgres + Redis in Docker

```bash
docker compose -f docker-compose.dev.yml up -d
```

Leave `DATABASE_URL` blank; the backend falls back to the `DB_HOST`/`DB_PORT`/
`DB_USERNAME`/`DB_PASSWORD`/`DB_NAME` variables.

**✅ Verify:** `docker ps` shows postgres and redis, or your Supabase URI is to hand.

---

## 5. Backend environment

```bash
cp apps/backend/.env.example apps/backend/.env     # Windows: copy apps\backend\.env.example apps\backend\.env
```

Fill it in. **Required** — the app will not work without these:

| Var | Notes |
|---|---|
| `DATABASE_URL` | Or the `DB_*` set for Option B |
| `DIRECT_URL` | Session-pooler URI; migrations use it |
| `JWT_SECRET` | Long random string. Generate a fresh one; don't reuse a shared value |

**Needed for the onboarding + portal flow:**

| Var | Notes |
|---|---|
| `GMAIL_USER` + `GMAIL_APP_PASSWORD` | **Both**, or email is only logged, never sent. A Gmail *App Password*, not your account password. Alternatively `SMTP_HOST`/`SMTP_USER`/`SMTP_PASS` |
| `MAIL_FROM` | From address on outbound mail |
| `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` | Document uploads and the generated submission PDF. Service role key, not the anon key — RLS blocks anon writes |
| `SUPABASE_BUCKET` | `hrms-files` |
| `CANDIDATE_PORTAL_URL` | e.g. `https://hrms-candidate-portal.vercel.app`. Invite emails link to `<this>/login`, and the origin is added to CORS automatically. Leave blank to use the built-in fallback form |
| `COMPANY_NAME` | Appears in invite emails and on the PDF |
| `PUBLIC_BASE_URL` | This API's own URL, used by the built-in fallback form |

**Optional:**

| Var | Effect when unset |
|---|---|
| `CORS_ORIGINS` | ⚠️ **every origin is allowed.** Set before exposing the API |
| `REDIS_URL` | In-memory cache — fine for a single instance |
| `EXPO_ACCESS_TOKEN` | Push still works; only enables Expo's enhanced push security |
| `ONBOARDING_TOKEN_SECRET` | Falls back to `JWT_SECRET` |
| `ONBOARDING_TOKEN_EXPIRY_DAYS` | Defaults to 7 |

Never set `EXPOSE_DEV_OTP` outside local development — it returns password-reset
codes in the HTTP response.

**✅ Verify:** `git status` does **not** list `apps/backend/.env`.

---

## 6. Migrations and seed data

> `migration:run` executes the **compiled** data source (`dist/data-source.js`), so
> you must build first. Skipping the build is the most common failure here.

```bash
npm run build   --workspace=apps/backend
npm run migration:run --workspace=apps/backend
```

Skipping migrations leaves two things broken in ways that are hard to diagnose:
`notifications.body` stays `varchar(255)`, so the detailed onboarding notification
**fails to insert entirely** (Postgres rejects oversized values rather than
truncating), and `onboarding_form_responses.submissionPdfPath` won't exist.

Demo data (**local/staging only** — it inserts demo logins):

```bash
npm run seed --workspace=apps/backend
```

Demo accounts, password `Admin@123`:
`admin@hrms.com` · `hr@hrms.com` · `manager@hrms.com` · `employee@hrms.com`

**✅ Verify:** `npm run migration:show --workspace=apps/backend` shows every
migration with `[X]`.

---

## 7. Run the backend

```bash
npm run start:dev --workspace=apps/backend     # or: npm run backend  (from root)
```

**✅ Verify:**

```bash
curl http://localhost:3000/api/v1/health       # expect {"status":"ok","schema":true}
```

`"schema": false` means migrations haven't run — go back to phase 6.
Interactive API docs: <http://localhost:3000/api/docs>.

---

## 8. Run the mobile app

### Quickest path — Expo Go

```bash
npm run mobile          # from root, or: cd apps/mobile && npx expo start
```

Press `a` (Android) / `i` (iOS), or scan the QR code. Everything works in Expo Go
**except remote push notifications**, which Expo Go dropped in SDK 53.

### Pointing the app at your backend

All endpoint config is in [apps/mobile/src/config/env.ts](apps/mobile/src/config/env.ts)
— the only place the host is defined.

- Emulator/simulator: works as-is (`10.0.2.2:3000` on Android, `localhost:3000` on iOS).
- **Physical device:** change `DEV_API_BASE_URL` to your machine's LAN address, e.g.
  `http://192.168.1.20:3000/api/v1`. The phone cannot reach `localhost`.
- Release builds use `PRODUCTION_API_BASE_URL`, deliberately empty so release builds
  fail loudly instead of silently talking to nothing.

### Native build (needed for push)

```bash
cd apps/mobile
npx expo prebuild --clean     # generates android/ + ios/ from app.json
npx expo run:android          # needs JDK 17 + Android SDK
```

Or from the repo root, `.\run-app.ps1` does the whole lot on Windows: installs deps,
starts the backend, boots an emulator, builds, installs and launches.

### Push notifications

Push needs an EAS project id and a development build — it will not work in Expo Go:

```bash
cd apps/mobile
npx eas init                                    # writes extra.eas.projectId into app.json
npx eas build --profile development -p android  # profiles are in eas.json
```

`extra.eas.projectId` is deliberately **absent** until `eas init` runs. Don't add a
placeholder: a non-empty invalid id is truthy, so the "not configured" guard in
`pushNotifications.ts` stops firing and token registration breaks instead of being
skipped.

**✅ Verify:** the app opens, and you can sign in with a demo account (requires the
backend from phase 7).

---

## 9. Candidate onboarding portal

The candidate portal is a **separate front end**, not built from this repo. This repo
provides its API.

1. Set `CANDIDATE_PORTAL_URL` on the backend (phase 5). Its origin is added to CORS
   automatically, so it needn't also be listed in `CORS_ORIGINS`.
2. Set the portal's own API base to `http://<your-host>:3000/api/v1`.
3. Build the portal UI from the spec and paste-ready prompt in
   [CANDIDATE_PORTAL.md](CANDIDATE_PORTAL.md).

Leave `CANDIDATE_PORTAL_URL` blank and invite emails instead link to the built-in
server-rendered form at `/api/v1/onboard-portal`, which drives the same API and is
enough to test the whole flow.

**End-to-end check:** sign in as `hr@hrms.com` → create an onboarding record → the
candidate gets a Login ID + password by email (or in the backend console when mail is
unconfigured) → they complete the form → HR receives an in-app notification plus an
email with the submission PDF attached.

---

## 10. Verify the whole repo

```bash
# Backend
npm run build   --workspace=apps/backend
npx tsc --noEmit -p apps/backend/tsconfig.json
cd apps/backend && npx eslint src && npx jest --ci && cd ../..

# Mobile
cd apps/mobile && npx tsc --noEmit && npx eslint . && npx jest --ci
npx expo export --platform android --output-dir dist   # proves it bundles; dist/ is gitignored
```

Expected: **0 type errors, 0 lint errors**, 48 backend tests and 1 mobile test
passing. Lint warnings are expected and don't fail anything.

---

## Troubleshooting

### Setup / dependencies

| Symptom | Cause | Fix |
|---|---|---|
| `npm`/`node` "not recognized" | Node not on PATH | Add Node's install folder to PATH; confirm with `node --version` in a **new** terminal |
| Mobile tests all fail: *"install @react-native/jest-preset"* | npm nested React Native under `apps/mobile/node_modules` instead of hoisting | Confirm `react-native` is in the **root** `package.json` (constraint #4), then `npm install` from the root |
| `Error: self-signed certificate in certificate chain` from `npm`/`expo` | Corporate network intercepts TLS and Node doesn't trust its root CA | Export the root CA to a `.pem` and set `NODE_EXTRA_CA_CERTS` to it. Do **not** use `NODE_TLS_REJECT_UNAUTHORIZED=0` |
| Metro 500 `Unable to resolve module @babel/runtime/...` | Metro not monorepo-aware | Already handled in `metro.config.js` (`watchFolders` + `nodeModulesPaths`). Restart with `npx expo start --clear` |

### Backend

| Symptom | Cause | Fix |
|---|---|---|
| `/health` returns `"schema": false` | Migrations not run | Phase 6 — **build first**, then `migration:run` |
| `migration:run` fails: cannot find `dist/data-source.js` | Ran before building | `npm run build --workspace=apps/backend` first |
| Migration hangs or errors on DDL | Running through the pgbouncer pooler | Migrations use `DIRECT_URL` (port 5432), not `DATABASE_URL` (6543) |
| HR never receives onboarding email | `GMAIL_APP_PASSWORD` empty ⇒ mail service is in dev mode | Set it (or the `SMTP_*` set). Until then the email body is written to the backend console — the in-app notification still works |
| Onboarding notification never appears | `notifications.body` still `varchar(255)`; oversized insert is rejected | Run the migrations |
| Upload/PDF fails: *"file storage is not configured"* | `SUPABASE_SERVICE_ROLE_KEY` missing | Set the **service role** key, not the anon key |
| Portal login works in curl but fails in the browser | CORS | Set `CANDIDATE_PORTAL_URL`; its origin is allowed automatically |
| `Could not reach file storage` | TLS-intercepting proxy | Point `NODE_EXTRA_CA_CERTS` at the proxy root CA |

### Mobile / Android

| Symptom | Cause | Fix |
|---|---|---|
| `ninja: Filename longer than 260 characters` | Repo path too deep (Windows MAX_PATH); NDK ninja ignores `LongPathsEnabled` | Move the repo to `C:\HRMS`, delete `apps/mobile/android`, `expo prebuild --clean` |
| `JAVA_HOME is set to an invalid directory` | Wrong JDK | Point `JAVA_HOME` at a **JDK 17** |
| Gradle can't find the `android` folder | It's generated, not committed | `npx expo prebuild --clean` |
| Red box **"Unable to load script"** | Dev server not running / no port forward | Start `npx expo start`, then `adb reverse tcp:8081 tcp:8081`, reload |
| Emulator boots then hangs | Host GPU/driver | Start with `-gpu swiftshader_indirect` |
| Push token never registers | Expo Go, or `eas init` not run | Push needs a development build and an EAS project id (phase 8) |
| `app.json` change has no effect | Stale generated native project | `npx expo prebuild --clean` |
| Disk full near the end of a build | `node_modules` + build output run to several GB | Free ≥ 10 GB |
