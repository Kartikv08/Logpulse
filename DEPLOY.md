# Deploying LogPulse for free

The full local stack (Kafka, ClickHouse, Zookeeper, Postgres, Redis + 5 Node
processes) has no realistic free managed-hosting equivalent — free managed
Kafka in particular doesn't really exist anymore (Upstash Kafka was
discontinued in 2025).

So this deploy path runs a **simplified architecture**: no Kafka, no
ClickHouse, no separate worker/ingest-gateway processes. The backend writes
logs straight to Postgres and serves them straight back out. This is
automatic — the backend and alert-engine both check for `CLICKHOUSE_URL` at
startup; if it's not set, they use Postgres instead. Your local
`docker-compose` setup is untouched and still works exactly as before.

What you end up with, all on free tiers:

| Piece | Where | Cost |
|---|---|---|
| Postgres (control plane + logs) | [Neon](https://neon.tech) | Free forever |
| Redis (cache + live-tail pub/sub) | [Upstash](https://upstash.com) | Free forever (256MB / 500k commands/mo) |
| Backend API (Fastify) | [Render](https://render.com) free web service | Free (sleeps after 15 min idle, wakes on request) |
| Frontend (Angular, static) | [Vercel](https://vercel.com) or [Netlify](https://netlify.com) | Free |
| Alert auto-firing | *(optional — see note at the end)* | — |

Log ingestion, search, the dashboard, live tail, and alert rule management
all work fully on this setup. The one thing that's optional is the
alert-engine's background polling loop, since free platforms generally don't
offer a free always-on background worker — see the note at the end.

## 1. Push the code to GitHub

```bash
cd logpulse
git init
git add .
git commit -m "Initial commit"
```

Create an empty repo on [github.com/new](https://github.com/new) (don't
initialize it with a README), then:

```bash
git remote add origin https://github.com/<your-username>/<repo-name>.git
git branch -M main
git push -u origin main
```

`.env` files are gitignored — only `.env.example` files are committed, so no
credentials leak into the repo.

## 2. Database — Neon Postgres

1. Sign up at [neon.tech](https://neon.tech), create a project.
2. Copy the connection string it gives you (starts `postgresql://...`,
   already includes `?sslmode=require`).
3. Run the three migrations against it:
   ```bash
   psql "<your-neon-connection-string>" -f infra/postgres/001_init.sql
   psql "<your-neon-connection-string>" -f infra/postgres/002_email_verification.sql
   psql "<your-neon-connection-string>" -f infra/postgres/003_logs_table.sql
   ```
4. Save that connection string — it's your `POSTGRES_URL`.

## 3. Cache/pub-sub — Upstash Redis

1. Sign up at [upstash.com](https://upstash.com), create a Redis database
   (any nearby region).
2. On the database page, copy the **`rediss://` connection string** (note
   the extra `s` — this is the TLS URL, required for a managed Redis to
   work with this app).
3. Save it — it's your `REDIS_URL`.

## 4. Backend — Render

1. Sign up at [render.com](https://render.com), connect your GitHub repo.
2. New → Web Service → pick the repo.
3. Settings:
   - **Root directory:** `apps/backend`
   - **Build command:** `cd ../.. && pnpm install && pnpm --filter @logpulse/shared-types build`
   - **Start command:** `npx tsx src/server.ts` (runs the TypeScript directly — no separate compile step)
4. Environment variables (Render dashboard → Environment):
   ```
   JWT_SECRET=<generate a long random string>
   CORS_ORIGIN=https://<your-frontend-domain>
   POSTGRES_URL=<from step 2>
   REDIS_URL=<from step 3>
   # Leave CLICKHOUSE_URL and KAFKA_BROKERS unset — this activates Postgres-only mode
   ```
   Deliberately **don't** set `NODE_ENV=production` here, for two reasons:
   it would make `pnpm install` skip `tsx` (a devDependency, but needed at
   runtime since this runs TypeScript directly with no separate compile
   step), and it would also switch off the dev-mode email-verification
   codes this deploy depends on (no email provider is wired up — see
   `apps/backend/src/routes/auth.ts`). `PORT` doesn't need setting either —
   Render injects its own and the app already reads `process.env.PORT`.
5. Deploy. Note the URL Render gives you (`https://your-app.onrender.com`) —
   that's your backend URL.

## 5. Frontend — Vercel or Netlify

1. Edit `apps/frontend/src/environments/environment.prod.ts` and set
   `apiUrl` and `ingestUrl` to your Render backend URL from step 4. Commit
   and push that change.
2. On Vercel/Netlify, import the repo:
   - **Root directory:** `apps/frontend`
   - **Build command:** `cd ../.. && pnpm install && pnpm --filter @logpulse/shared-types build && cd apps/frontend && npx ng build`
   - **Output directory:** `apps/frontend/dist/logpulse-frontend/browser`
3. Deploy. Then go back to Render (step 4) and update `CORS_ORIGIN` to this
   frontend's real URL.

## 6. Try it

Visit your frontend URL, register an org, verify with the dev code (still
shown on-screen since no email provider is configured — see the Settings
page to eventually wire one up), create a project, and send it logs:

```bash
curl -X POST https://your-app.onrender.com/v1/logs/ingest \
  -H "Content-Type: application/json" \
  -H "x-api-key: <your project's api key>" \
  -d '{"service":"my-app","logs":[{"level":"info","message":"hello from prod"}]}'
```

That's also the integration path for "anyone can include this in their
project" — point their app's logger at `POST <your-backend-url>/v1/logs/ingest`
with their project's API key in `x-api-key`.

## Note on automatic alert firing

`alert-engine` is a standalone process that polls every 30s and fires alerts
— it has no HTTP server, so it doesn't fit Render's free tier (which only
covers one always-on **web** service; background workers there start at
$7/mo). Alert **rules** (create/edit/enable/disable) and manually
acknowledging/resolving events work fine on the free setup above — what you
lose is the automatic polling that fires new alerts on its own.

Options, cheapest first:
- Skip it. Everything else works.
- Run `apps/alert-engine` on your own machine or a free-tier VM (e.g.
  Oracle Cloud's Always Free tier) pointed at the same Neon/Upstash
  credentials — it's a plain `node` process, nothing exotic.
- Pay for a small Render background worker ($7/mo) if you want it
  fully hosted.
