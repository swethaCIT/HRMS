# Deployment

## Which platform — and why not Vercel

**Use Render for the API. You do not need Vercel for this project.**

`apps/` contains exactly two things: `backend` (NestJS) and `mobile` (React Native).
There is **no web frontend**, and React Native compiles to an APK/IPA — it is installed on a
phone, not hosted. So Vercel has nothing to deploy here.

Forcing the NestJS API onto Vercel costs real work and breaks features:

| | Render | Vercel |
|---|---|---|
| Process model | Persistent Node process | Serverless, per-request |
| `main.ts` works as-is (`app.listen`) | ✅ | ❌ needs a serverless adapter + `vercel.json` |
| Cron jobs (`@Cron(EVERY_MINUTE)` ×2) | ✅ run normally | ❌ **never fire** — must be rewritten as HTTP endpoints + Vercel Cron |
| DB connection pooling | ✅ pool reused across requests | ⚠️ new connections per invocation |
| In-memory cache | ✅ shared | ❌ per-invocation — Redis becomes mandatory |
| Cold starts | None | On every idle request |

The two crons are not cosmetic: `calendar-reminder.service.ts` sends meeting reminders and
`notifications.service.ts` retries failed deliveries. On Vercel both stop silently — the build
goes green and the feature is simply dead.

> Revisit Vercel **if you add a web dashboard**. That belongs there; the API does not.

---

## Deploying the API to Render

### 1. Create the service

Dashboard → **New → Blueprint** → select this repo. It reads [`render.yaml`](render.yaml).

Or manually: **New → Web Service**, then

| Field | Value |
|---|---|
| Root directory | *(leave blank — build from the repo root)* |
| Build command | `npm ci && npm run build --workspace=apps/backend` |
| Start command | `node apps/backend/dist/main` |
| Health check path | `/api/v1/health` |
| Node version | 22 |

The repo root matters: npm workspaces hoists the only lockfile there, so `npm ci` from
`apps/backend` fails.

### 2. Set the environment variables

Required — the API will not start without these:

| Variable | Value |
|---|---|
| `DATABASE_URL` | Supabase **transaction** pooler, port **6543** |
| `DIRECT_URL` | Supabase **session** pooler, port **5432** (migrations need this) |
| `DB_SCHEMA` | `public` |
| `JWT_SECRET` | A long random string. **Generate a new one for production** |
| `NODE_ENV` | `production` |

Optional — each degrades cleanly if absent:

| Variable | Effect when unset |
|---|---|
| `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` | Document uploads disabled (503 on upload only) |
| `SMTP_HOST/PORT/USER/PASS` | Emails logged, not sent |
| `EXPO_ACCESS_TOKEN` | Push still works — the token only enables Expo's enhanced security |
| `REDIS_URL` | In-memory cache — fine for **one** instance (see scaling below) |
| `CORS_ORIGINS` | ⚠️ **all origins allowed** — set this before going live |
| `CANDIDATE_PORTAL_URL` | Welcome emails link to the built-in onboarding page instead of the deployed portal |

**Never set `EXPOSE_DEV_OTP` in production** — it returns password-reset codes in the HTTP
response.

### 3. Migrations run automatically

`preDeployCommand` runs `migration:run` before the new version takes traffic. Production sets
`synchronize: false`, so migrations are the only thing that creates or alters tables.

If a migration fails, the deploy stops and the old version keeps serving — which is what you
want. And if one is ever skipped, `/api/v1/health` returns **503**, so the health check fails
rather than the app quietly erroring on every request.

### 4. Free plan — what changes, and how it's handled

The blueprint is configured for **`plan: free`**. Two consequences, both already dealt with:

**a) Migrations run at start, not pre-deploy.** `preDeployCommand` is a paid feature, so
`startCommand` runs `migration:run` first. TypeORM skips already-applied migrations, so this is
safe on every restart — and restarts are frequent on free. If a migration fails the process
exits and the deploy is marked failed, which beats booting against a half-migrated schema.

**b) The service sleeps after ~15 minutes idle — and the cron timers sleep with it.**
This is the one that matters: `calendar-reminder.service.ts` and `notifications.service.ts` both
run `@Cron(EVERY_MINUTE)`, and on a sleeping service **meeting reminders simply stop going out.**

To fix that without paying, an external scheduler calls a job endpoint, which **wakes the
service and runs the work**:

```
POST https://<your-service>.onrender.com/api/v1/jobs/tick
Header: x-cron-secret: <the CRON_SECRET value from Render>
```

Set it up on any free scheduler — [cron-job.org](https://cron-job.org), UptimeRobot, or a
GitHub Actions workflow — at **every 5 minutes**. The reminder window is 10 minutes, so a
5-minute cadence gives each occurrence two chances to be caught.

Both jobs are **idempotent**: reminders are deduplicated per occurrence and the retry only
touches rows already marked `FAILED`. An extra call is harmless; a missed one is picked up by
the next.

`CRON_SECRET` is generated automatically by the blueprint — copy it from the Render dashboard
into your scheduler. Without it the endpoint returns **503 (disabled)** rather than being
publicly callable, and a wrong value returns 403. The endpoint is excluded from Swagger and
from rate limiting.

**What free still costs you**

| | Effect |
|---|---|
| Cold start | ~50s on the first request after sleeping. The 5-minute ping mostly avoids this |
| 750 instance-hours/month | One always-pinged service ≈ 730h — it fits, but only if it's your **only** free service |
| Single instance | Fine. The in-memory cache and crons both assume one instance anyway |

Upgrade to Starter (~$7/mo) when the cold starts start to annoy real users — nothing in the
config needs to change except `plan:`, and you can then move migrations back to
`preDeployCommand`.

---

## Before you go live

1. **Rotate the credentials.** The database password and Supabase secret key used in
   development were shared in a chat transcript. Generate new ones and set them only in
   Render's dashboard.
2. **Set `CORS_ORIGINS`.** Unset means every origin is allowed. The
   `CANDIDATE_PORTAL_URL` origin is appended automatically, so the candidate
   portal does not need listing here as well.
3. **Set `CANDIDATE_PORTAL_URL`** to the deployed candidate portal
   (`https://hrms-candidate-portal.vercel.app`), and set the portal's own API base
   to `https://<your-service>.onrender.com/api/v1`. See [CANDIDATE_PORTAL.md](CANDIDATE_PORTAL.md)
   for the full contract. Left unset, invite emails link to the built-in
   server-rendered form instead, which also works.
4. **Generate a fresh `JWT_SECRET`.** Don't reuse the dev value — anyone holding it can forge
   a token for any account.
5. **Point the mobile app at the deployed URL:** set `PRODUCTION_API_BASE_URL` in
   `apps/mobile/src/config/env.ts` to `https://<your-service>.onrender.com/api/v1`, then
   rebuild. Release builds fail loudly while it is empty — by design.
6. **Seed, if this is a fresh database:**
   `npm run seed --workspace=apps/backend` (uses `DIRECT_URL`).
   Skip this on a real production database — it inserts demo logins.
7. **Verify the deployment:**
   ```bash
   curl https://<your-service>.onrender.com/api/v1/health     # expect {"status":"ok","schema":true}
   node tools/api-test/run.mjs --url https://<your-service>.onrender.com/api/v1
   ```
   The harness expects the seeded demo data, so run it against staging — **not** against a
   production database with real people in it.

---

## Scaling past one instance

The cache is in-memory by default, which is per-process. With two or more instances a role
change invalidates the cache on only the instance that served the request, and the other keeps
the old role for up to 30 seconds. Before scaling out, add a Render Redis instance and set
`REDIS_URL` — the app picks it up automatically.

The two cron jobs also assume a single instance. With several, each one runs them, so
reminders would be sent more than once. Solving that properly needs a distributed lock or a
dedicated worker service.

---

## Note on `NODE_EXTRA_CA_CERTS`

Only needed on the office network, whose TLS interception (Netskope) breaks HTTPS calls to
Supabase Storage from Node. **Do not set it on Render** — it has no such proxy.
