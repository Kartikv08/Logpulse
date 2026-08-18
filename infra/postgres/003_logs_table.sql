-- ============================================================
--  LogPulse — PostgreSQL Schema (v3) — logs table for deploys
--  without ClickHouse/Kafka (see apps/backend/src/services/log.service.ts)
-- ============================================================

CREATE TABLE IF NOT EXISTS logs (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL,
  timestamp   TIMESTAMPTZ NOT NULL DEFAULT now(),
  level       TEXT NOT NULL,
  service     TEXT NOT NULL,
  message     TEXT NOT NULL,
  trace_id    TEXT NOT NULL DEFAULT '',
  span_id     TEXT NOT NULL DEFAULT '',
  user_id     TEXT NOT NULL DEFAULT '',
  fingerprint TEXT NOT NULL DEFAULT '',
  geo_country TEXT NOT NULL DEFAULT '',
  geo_city    TEXT NOT NULL DEFAULT '',
  host        TEXT NOT NULL DEFAULT '',
  duration_ms INT  NOT NULL DEFAULT 0,
  meta        JSONB NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_logs_project_ts   ON logs(project_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_logs_project_trace ON logs(project_id, trace_id);
CREATE INDEX IF NOT EXISTS idx_logs_fingerprint   ON logs(project_id, fingerprint) WHERE fingerprint != '';
