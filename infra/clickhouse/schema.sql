-- ============================================================
--  LogPulse — ClickHouse Schema
--  Run: cat schema.sql | clickhouse-client --multiquery
-- ============================================================

CREATE DATABASE IF NOT EXISTS logpulse;

-- ── Primary log table ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS logpulse.logs (
  id            String,
  project_id    LowCardinality(String),
  timestamp     DateTime64(3, 'UTC'),
  level         LowCardinality(String),
  service       LowCardinality(String),
  message       String,
  trace_id      String     DEFAULT '',
  span_id       String     DEFAULT '',
  user_id       String     DEFAULT '',
  fingerprint   String     DEFAULT '',
  geo_country   LowCardinality(String) DEFAULT '',
  geo_city      String     DEFAULT '',
  host          LowCardinality(String) DEFAULT '',
  duration_ms   UInt32     DEFAULT 0,
  meta          String     DEFAULT '{}',

  INDEX idx_trace   (trace_id)    TYPE bloom_filter(0.01) GRANULARITY 1,
  INDEX idx_finger  (fingerprint) TYPE bloom_filter(0.01) GRANULARITY 1,
  INDEX idx_message (message)     TYPE tokenbf_v1(32768, 3, 0) GRANULARITY 1
)
ENGINE = MergeTree()
PARTITION BY (project_id, toYYYYMM(timestamp))
ORDER BY (project_id, timestamp, level, service)
TTL toDateTime(timestamp) + INTERVAL 30 DAY DELETE
SETTINGS index_granularity = 8192;

-- ── Pre-aggregated hourly counts ─────────────────────────────
CREATE TABLE IF NOT EXISTS logpulse.log_counts_hourly (
  project_id  LowCardinality(String),
  hour        DateTime,
  service     LowCardinality(String),
  level       LowCardinality(String),
  count       UInt64
)
ENGINE = SummingMergeTree(count)
PARTITION BY toYYYYMM(hour)
ORDER BY (project_id, hour, service, level);

CREATE MATERIALIZED VIEW IF NOT EXISTS logpulse.log_counts_hourly_mv
TO logpulse.log_counts_hourly AS
SELECT
  project_id,
  toStartOfHour(timestamp) AS hour,
  service,
  level,
  count() AS count
FROM logpulse.logs
GROUP BY project_id, hour, service, level;

-- ── Error fingerprint groups ─────────────────────────────────
CREATE TABLE IF NOT EXISTS logpulse.error_groups (
  project_id    LowCardinality(String),
  fingerprint   String,
  service       LowCardinality(String),
  message       String,
  level         LowCardinality(String),
  first_seen    DateTime64(3, 'UTC'),
  last_seen     DateTime64(3, 'UTC'),
  count         UInt64
)
ENGINE = ReplacingMergeTree(last_seen)
ORDER BY (project_id, fingerprint);

CREATE MATERIALIZED VIEW IF NOT EXISTS logpulse.error_groups_mv
TO logpulse.error_groups AS
SELECT
  project_id,
  fingerprint,
  service,
  anyLast(message)  AS message,
  anyLast(level)    AS level,
  min(timestamp)    AS first_seen,
  max(timestamp)    AS last_seen,
  count()           AS count
FROM logpulse.logs
WHERE fingerprint != ''
GROUP BY project_id, fingerprint, service;

-- ── 5-min volume buckets ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS logpulse.log_counts_5min (
  project_id  LowCardinality(String),
  bucket      DateTime,
  level       LowCardinality(String),
  count       UInt64
)
ENGINE = SummingMergeTree(count)
ORDER BY (project_id, bucket, level);

CREATE MATERIALIZED VIEW IF NOT EXISTS logpulse.log_counts_5min_mv
TO logpulse.log_counts_5min AS
SELECT
  project_id,
  toStartOfFiveMinutes(timestamp) AS bucket,
  level,
  count() AS count
FROM logpulse.logs
GROUP BY project_id, bucket, level;
