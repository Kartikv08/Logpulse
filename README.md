# LogPulse — Distributed Log Analyzer (Phase 2)

> Full-stack distributed log ingestion, real-time streaming, storage, and alerting.
> **Node.js (Fastify) + Angular 17 + ClickHouse + Kafka + Redis + PostgreSQL**

---

## Architecture

```
Producers (SDK / HTTP)
       │
       ▼
┌─────────────────────┐   Port 3001
│   Ingest Gateway    │ ← Fastify — rate limit, API key auth, validate
│  @logpulse/ingest   │
└─────────────────────┘
       │  Kafka topic: "logs" (partitioned by project_id)
       ▼
┌─────────────────────┐
│    Kafka Broker     │ ← Buffer & replay
└─────────────────────┘
       │
       ▼
┌─────────────────────┐
│  BullMQ Worker      │ ← Kafka consumer → enrich → ClickHouse batch write
│  @logpulse/worker   │   + Redis publish for live tail
└─────────────────────┘
       │
       ├──────────────────────────────┐
       ▼                              ▼
┌───────────────┐           ┌──────────────┐
│  ClickHouse   │           │    Redis     │
│  (log store)  │           │ cache+pubsub │
└───────────────┘           └──────────────┘
       │                              │
       └──────────────┬───────────────┘
                      ▼
┌─────────────────────────────────────┐   Port 3000
│         Backend API                 │ ← Fastify + @fastify/jwt + @fastify/websocket
│         @logpulse/backend           │
│  /v1/logs  /v1/alerts  /v1/traces  │
│  /v1/live/:projectId/tail  (WS)    │
└─────────────────────────────────────┘
       │
       ▼
┌─────────────────────┐
│  Alert Engine       │ ← Polls PG rules → queries CH → fires alerts
│ @logpulse/alert-eng │   → Redis pub/sub → WebSocket → Angular
└─────────────────────┘
       │
       ▼
┌─────────────────────┐   Port 4200
│  Angular 17         │ ← Dashboard / Log Explorer / Alerts / Settings
│  @logpulse/frontend │   WebSocket live tail via LiveTailService
└─────────────────────┘
```

---

## Monorepo structure

```
logpulse/
├── apps/
│   ├── backend/           ← Main REST + WebSocket API (port 3000)
│   │   └── src/
│   │       ├── db/        ← clickhouse.ts, postgres.ts, redis.ts, kafka.ts
│   │       ├── services/  ← log.service.ts, alert.service.ts, project.service.ts, auth.service.ts
│   │       ├── routes/    ← logs, projects, alerts, dashboard, traces, search, live, auth
│   │       └── plugins/   ← auth.plugin.ts (JWT decorator)
│   ├── ingest-gateway/    ← High-throughput log ingestion (port 3001)
│   ├── worker/            ← Kafka consumer + BullMQ + ClickHouse writer
│   ├── alert-engine/      ← Rule evaluator + dispatcher (Slack/email/PD/webhook)
│   └── frontend/          ← Angular 17 app (port 4200)
│       └── src/app/
│           ├── core/      ← api.service.ts, auth.service.ts, auth.guard.ts, project.service.ts, live-tail.service.ts
│           └── features/  ← auth (login/register/verify-email), dashboard, log-explorer, alerts, settings
├── packages/
│   └── shared-types/      ← TypeScript interfaces shared by all apps
└── infra/
    ├── docker/            ← docker-compose.yml (CH + Redis + PG + Kafka + Kafka-UI)
    ├── clickhouse/        ← schema.sql (MergeTree + materialized views)
    └── postgres/          ← 001_init.sql, 002_email_verification.sql, 003_logs_table.sql
```

### Running without Kafka/ClickHouse

The backend and alert-engine both check `CLICKHOUSE_URL` at startup — if it's
unset, logs are stored and queried straight from Postgres's `logs` table
(see `003_logs_table.sql`) instead of going through Kafka → worker →
ClickHouse. Ingestion in that mode goes directly through the backend's own
`POST /v1/logs/ingest`, so `worker` and `ingest-gateway` aren't needed at
all. Useful for a lightweight deploy; local dev defaults to the full
Kafka/ClickHouse path via `apps/*/.env.example`.

---

## Quick Start

### Step 1 — Start infrastructure

```bash
cd logpulse

# Spin up ClickHouse, Redis, PostgreSQL, Kafka (+ Kafka UI on :8080)
pnpm infra:up

# Wait ~20s for all services to become healthy, then verify:
docker compose -f infra/docker/docker-compose.yml ps
```

### Step 2 — Apply DB schemas

```bash
# PostgreSQL — users, projects, alert rules, saved searches, logs table
pnpm db:migrate
# or manually, in order:
psql postgres://logpulse:logpulse_dev@localhost:5432/logpulse -f infra/postgres/001_init.sql
psql postgres://logpulse:logpulse_dev@localhost:5432/logpulse -f infra/postgres/002_email_verification.sql
psql postgres://logpulse:logpulse_dev@localhost:5432/logpulse -f infra/postgres/003_logs_table.sql

# ClickHouse — logs table + materialized views
cat infra/clickhouse/schema.sql | clickhouse-client --multiquery
# or via HTTP:
curl http://localhost:8123/ --data-binary @infra/clickhouse/schema.sql
```

### Step 3 — Install dependencies

```bash
pnpm install
pnpm --filter @logpulse/shared-types build
```

### Step 4 — Run all services

```bash
# All 5 services at once (backend + frontend + worker + ingest + alerts)
pnpm dev

# Backend + frontend only — pair with an unset CLICKHOUSE_URL (see
# "Running without Kafka/ClickHouse" above) if infra isn't running:
pnpm dev:no-infra
```

| Service         | Port | Command              |
|-----------------|------|----------------------|
| Backend API     | 3000 | `pnpm dev:backend`   |
| Ingest Gateway  | 3001 | `pnpm dev:ingest`    |
| Worker          | —    | `pnpm dev:worker`    |
| Alert Engine    | —    | `pnpm dev:alerts`    |
| Angular         | 4200 | `pnpm dev:frontend`  |

---

## All API Endpoints

### Auth

```bash
POST /v1/auth/register      { email, name, password, orgName }
                             → 201 { user, requiresVerification: true, devCode? }
                             creates the org + user but does NOT log in yet
POST /v1/auth/verify-email  { email, code }        → { token, user, org }
POST /v1/auth/resend-code   { email }               → { requiresVerification, devCode? }
POST /v1/auth/login         { email, password }     → { token, user, org }
                             401 if the password is wrong, 403 + requiresVerification
                             if the account hasn't been verified yet
GET  /v1/auth/me            (Bearer token required) → { user, org }
POST /v1/auth/refresh       (Bearer token required)
```

`devCode` is only present when `NODE_ENV !== 'production'` — no email
provider is wired up, so in dev the verification code comes back directly in
the API response instead of being emailed.

### Logs

```bash
GET  /v1/logs            ?projectId,level,service,search,traceId,from,to,limit,cursor
POST /v1/logs/ingest     { service, logs[] }   (x-api-key header)
GET  /v1/logs/stats      ?projectId,windowMinutes
GET  /v1/logs/errors     ?projectId            (error fingerprint groups)
GET  /v1/logs/services   ?projectId
GET  /v1/logs/trace/:id  ?projectId
```

### Projects

```bash
GET    /v1/projects
POST   /v1/projects              { name, environment, retentionDays }
GET    /v1/projects/:id
PATCH  /v1/projects/:id          { name, retentionDays }
GET    /v1/projects/:id/api-keys
POST   /v1/projects/:id/api-keys  { name }
DELETE /v1/projects/:id/api-keys/:keyId
```

### Alerts

```bash
GET    /v1/alerts/events          ?projectId,status
PATCH  /v1/alerts/events/:id      { status: 'acknowledged'|'resolved'|'silenced' }
GET    /v1/alerts/rules           ?projectId
POST   /v1/alerts/rules           { projectId, name, severity, conditionType, ... }
PATCH  /v1/alerts/rules/:id       (partial update)
PATCH  /v1/alerts/rules/:id/toggle
DELETE /v1/alerts/rules/:id
```

### Dashboard

```bash
GET /v1/dashboard/stats    ?projectId
GET /v1/dashboard/overview ?projectId   (stats + recent alerts in one call)
```

### Traces

```bash
GET /v1/traces              ?projectId,service,limit
GET /v1/traces/:traceId     ?projectId
```

### Saved Searches

```bash
GET    /v1/search/saved     ?projectId
POST   /v1/search/saved     { projectId, name, query }
DELETE /v1/search/saved/:id
```

### WebSocket

```
WS  /v1/live/:projectId/tail

# On connect, receives:
{ "type": "connected", "projectId": "proj_001", "ts": "..." }

# Send filter update anytime:
{ "level": "error", "service": "payment-api" }

# Receives in real-time:
{ "type": "log",   "data": { ...LogEntry } }
{ "type": "alert", "data": { ...AlertEvent } }
```

---

## Sending Logs (SDK usage)

Both endpoints authenticate the same way — a project's real API key in the
`x-api-key` header (get one from Settings → Ingest & SDK after creating a
project, or the response of `POST /v1/projects`). There's no fallback to a
client-supplied project ID; an invalid or missing key is rejected with 401.

```bash
# Via ingest gateway (Kafka → worker → ClickHouse path)
curl -X POST http://localhost:3001/v1/ingest/logs \
  -H "Content-Type: application/json" \
  -H "x-api-key: <your project's api key>" \
  -d '{
    "service": "my-api",
    "logs": [
      { "level": "info",  "message": "Request processed", "durationMs": 142 },
      { "level": "error", "message": "DB timeout after 5000ms", "durationMs": 5012 }
    ]
  }'

# Via backend API directly — same auth, and the only ingestion path when
# running without Kafka/ClickHouse (writes straight to Postgres)
curl -X POST http://localhost:3000/v1/logs/ingest \
  -H "Content-Type: application/json" \
  -H "x-api-key: <your project's api key>" \
  -d '{ "service": "my-api", "logs": [{ "level": "info", "message": "Hello" }] }'
```

A small script at `scripts/simulate-traffic.mjs` sends a continuous stream
of realistic fake traffic for local testing:
`node scripts/simulate-traffic.mjs <apiKey>` (add `--burst` to also trip the
seeded "Payment service errors" alert rule).

---

## Adding a new Angular component / page

```bash
cd apps/frontend

# New page
ng generate component features/trace-viewer --standalone --style=none --skip-tests

# New service
ng generate service core/trace --skip-tests

# New pipe
ng generate pipe shared/duration --standalone --skip-tests
```

Then register the route in `src/app/app.config.ts` and add a nav icon in `app.component.ts`.

## Adding a new backend route

1. Create `apps/backend/src/routes/my-route.ts`
2. Register in `src/server.ts`:
   ```typescript
   import { myRoute } from './routes/my-route.js'
   await app.register(myRoute, { prefix: '/v1/my-route' })
   ```

---

## Environment variables

Copy each app's `.env.example` to `.env` (gitignored) and fill in real
values — local dev defaults already match `docker-compose.yml`.

| App             | Key env vars                                                    |
|-----------------|-------------------------------------------------------------------|
| backend         | `POSTGRES_URL`, `REDIS_HOST`/`REDIS_PORT` or `REDIS_URL`, `CLICKHOUSE_URL`*, `KAFKA_BROKERS`*, `JWT_SECRET` |
| ingest-gateway  | `KAFKA_BROKERS`, `REDIS_HOST`/`REDIS_PORT` or `REDIS_URL`, `POSTGRES_URL` |
| worker          | `KAFKA_BROKERS`, `REDIS_HOST`/`REDIS_PORT` or `REDIS_URL`, `CLICKHOUSE_URL` |
| alert-engine    | `POSTGRES_URL`, `CLICKHOUSE_URL`*, `REDIS_HOST`/`REDIS_PORT` or `REDIS_URL` |

`REDIS_URL` (a full `redis://` or `rediss://` connection string) takes
priority over `REDIS_HOST`/`REDIS_PORT` when set — needed for any managed
Redis provider that requires a password/TLS, since those can't be expressed
as a bare host/port pair.

\* Leave `CLICKHOUSE_URL` unset on the backend and alert-engine to run in
Postgres-only mode — see "Running without Kafka/ClickHouse" above.

---

## Tech stack

| Layer       | Technology              | Purpose                                  |
|-------------|-------------------------|------------------------------------------|
| Ingest API  | Fastify 4               | 75k+ req/s, schema validation, auth      |
| Queue       | Apache Kafka + KafkaJS  | Durable buffering, topic per project     |
| Workers     | BullMQ + Redis          | Reliable job processing, backpressure    |
| Log store   | ClickHouse              | Billions of rows, <200ms p99 queries     |
| Cache/PS    | Redis (ioredis)         | Hot caches, pub/sub for live tail        |
| Relational  | PostgreSQL 16           | Users, projects, alert rules             |
| Backend API | Fastify + JWT + WS      | REST + WebSocket live tail               |
| Frontend    | Angular 17 (Signals)    | Dashboard, log explorer, alerts          |
| Live tail   | WebSocket + Redis PS    | Real-time log streaming to browser       |
| Alerting    | Custom engine + PG      | Threshold / change-rate / absence rules  |
| Dispatch    | Slack, PD, Email, WH    | Multi-channel notifications              |
