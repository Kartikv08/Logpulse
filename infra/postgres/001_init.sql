-- ============================================================
--  LogPulse — PostgreSQL Schema (v1)
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ── Organisations ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS organisations (
  id         TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  name       TEXT NOT NULL,
  slug       TEXT NOT NULL UNIQUE,
  plan       TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free','pro','enterprise')),
  created_at TIMESTAMPTZ DEFAULT now()
);

-- ── Users ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  avatar_url    TEXT,
  created_at    TIMESTAMPTZ DEFAULT now()
);

-- ── Org memberships ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS org_memberships (
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id    TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  role      TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member','viewer')),
  joined_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (user_id, org_id)
);

-- ── Projects ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS projects (
  id             TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  org_id         TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  slug           TEXT NOT NULL,
  environment    TEXT NOT NULL DEFAULT 'production' CHECK (environment IN ('production','staging','development')),
  api_key        TEXT NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(32), 'hex'),
  retention_days INT  NOT NULL DEFAULT 30,
  created_at     TIMESTAMPTZ DEFAULT now(),
  updated_at     TIMESTAMPTZ DEFAULT now(),
  UNIQUE (org_id, slug)
);

-- ── Alert rules ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS alert_rules (
  id              TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  severity        TEXT NOT NULL DEFAULT 'high' CHECK (severity IN ('critical','high','medium')),
  condition_type  TEXT NOT NULL DEFAULT 'threshold' CHECK (condition_type IN ('threshold','change_rate','absence')),
  window_seconds  INT  NOT NULL DEFAULT 300,
  threshold       NUMERIC NOT NULL DEFAULT 50,
  level           TEXT,
  service         TEXT,
  enabled         BOOLEAN NOT NULL DEFAULT true,
  channels        JSONB NOT NULL DEFAULT '[]',
  created_at      TIMESTAMPTZ DEFAULT now()
);

-- ── Alert events ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS alert_events (
  id          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  rule_id     TEXT NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
  rule_name   TEXT NOT NULL,
  project_id  TEXT NOT NULL,
  severity    TEXT NOT NULL,
  service     TEXT NOT NULL DEFAULT '',
  message     TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','acknowledged','resolved','silenced')),
  value       NUMERIC NOT NULL DEFAULT 0,
  fired_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

-- ── Saved searches ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS saved_searches (
  id         TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  query      JSONB NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- ── API keys (extra named keys beyond the project default) ────
CREATE TABLE IF NOT EXISTS api_keys (
  id         TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  key_hash   TEXT NOT NULL UNIQUE,
  last_used  TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- ── Indexes ───────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_projects_org      ON projects(org_id);
CREATE INDEX IF NOT EXISTS idx_alert_rules_proj  ON alert_rules(project_id);
CREATE INDEX IF NOT EXISTS idx_alert_events_rule ON alert_events(rule_id, fired_at DESC);
CREATE INDEX IF NOT EXISTS idx_alert_events_proj ON alert_events(project_id, status);
CREATE INDEX IF NOT EXISTS idx_saved_searches    ON saved_searches(project_id, user_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_proj     ON api_keys(project_id);

-- ── Seed data ─────────────────────────────────────────────────
INSERT INTO organisations (id, name, slug, plan) VALUES
  ('org_001', 'Acme Corp', 'acme-corp', 'pro')
ON CONFLICT DO NOTHING;

INSERT INTO users (id, email, name, password_hash) VALUES
  ('usr_001', 'admin@acme.com', 'Admin User',
   '$2b$10$placeholder_hash_change_before_prod')
ON CONFLICT DO NOTHING;

INSERT INTO org_memberships (user_id, org_id, role) VALUES
  ('usr_001', 'org_001', 'owner')
ON CONFLICT DO NOTHING;

INSERT INTO projects (id, org_id, name, slug, environment, api_key, retention_days) VALUES
  ('proj_001', 'org_001', 'production-api', 'production-api', 'production', 'lp_live_demo_key_001', 30),
  ('proj_002', 'org_001', 'staging-api',    'staging-api',    'staging',    'lp_stg_demo_key_002',  14)
ON CONFLICT DO NOTHING;

INSERT INTO alert_rules (id, project_id, name, severity, condition_type, window_seconds, threshold, level, enabled, channels) VALUES
  ('rule_001', 'proj_001', 'High error rate',        'critical', 'threshold', 300, 50, 'error', true, '[]'),
  ('rule_002', 'proj_001', 'Payment service errors', 'high',     'threshold',  60, 10, 'error', true, '[]'),
  ('rule_003', 'proj_001', 'Auth slow queries',      'medium',   'threshold', 120, 20, 'warn',  true, '[]')
ON CONFLICT DO NOTHING;
