import 'dotenv/config'
import pg from 'pg'
import { Redis } from 'ioredis'
import { evaluateRule } from './evaluator.js'
import { dispatch } from './dispatcher.js'
import type { AlertRule, AlertEvent } from '@logpulse/shared-types'
import { randomUUID } from 'crypto'

// ── Clients ───────────────────────────────────────────────────────────────────
const pool = new pg.Pool({
  connectionString: process.env['POSTGRES_URL'] ??
    'postgres://logpulse:logpulse_dev@localhost:5432/logpulse',
})

const redis = process.env['REDIS_URL']
  ? new Redis(process.env['REDIS_URL'])
  : new Redis({
      host: process.env['REDIS_HOST'] ?? 'localhost',
      port: Number(process.env['REDIS_PORT'] ?? 6379),
    })

const EVAL_INTERVAL = Number(process.env['EVAL_INTERVAL_MS'] ?? 30_000)

// ── Load all enabled rules from PostgreSQL ────────────────────────────────────
async function loadRules(): Promise<AlertRule[]> {
  const { rows } = await pool.query<any>(`
    SELECT id, project_id, name, severity, condition_type, window_seconds,
           threshold, level, service, enabled, channels
    FROM alert_rules WHERE enabled = true
  `)
  return rows.map((r: any) => ({
    id: r.id,
    projectId: r.project_id,
    name: r.name,
    severity: r.severity,
    conditionType: r.condition_type,
    windowSeconds: r.window_seconds,
    threshold: Number(r.threshold),
    level: r.level ?? undefined,
    service: r.service ?? undefined,
    enabled: r.enabled,
    channels: typeof r.channels === 'string' ? JSON.parse(r.channels) : (r.channels ?? []),
    createdAt: '',
  }))
}

// ── Persist and broadcast a fired alert ──────────────────────────────────────
async function persistAndBroadcast(rule: AlertRule, value: number, message: string): Promise<void> {
  // Write event to PostgreSQL
  const { rows } = await pool.query<any>(`
    INSERT INTO alert_events (id, rule_id, rule_name, project_id, severity, service, message, value)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    RETURNING id, rule_id, rule_name, project_id, severity, service,
              message, status, value,
              to_char(fired_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS fired_at
  `, [
    randomUUID(), rule.id, rule.name, rule.projectId,
    rule.severity, rule.service ?? 'all', message, value,
  ])

  const event: AlertEvent = {
    id: rows[0].id,
    ruleId: rows[0].rule_id,
    ruleName: rows[0].rule_name,
    projectId: rows[0].project_id,
    severity: rows[0].severity,
    service: rows[0].service,
    message: rows[0].message,
    status: 'open',
    value: Number(rows[0].value),
    firedAt: rows[0].fired_at,
  }

  // Publish to Redis pub/sub (→ WebSocket → Angular)
  await redis.publish(`alerts:${rule.projectId}`, JSON.stringify({ type: 'alert', data: event }))

  // Dispatch to configured channels
  await dispatch(rule, event)

  console.log(`[alert] fired: "${rule.name}" — ${message}`)
}

// ── De-duplicate: don't fire the same rule twice within its window ────────────
async function isCooldown(ruleId: string): Promise<boolean> {
  const key = `alert_cooldown:${ruleId}`
  const exists = await redis.exists(key)
  if (exists) return true
  await redis.set(key, '1', 'EX', 60) // 60s cooldown
  return false
}

// ── Evaluation tick ───────────────────────────────────────────────────────────
async function tick(): Promise<void> {
  let rules: AlertRule[]
  try {
    rules = await loadRules()
  } catch (err) {
    console.error('[alert-engine] failed to load rules:', err)
    return
  }

  console.log(`[alert-engine] evaluating ${rules.length} rules`)

  await Promise.allSettled(
    rules.map(async rule => {
      try {
        const result = await evaluateRule(rule)
        if (result.fired) {
          const onCooldown = await isCooldown(rule.id)
          if (!onCooldown) {
            await persistAndBroadcast(rule, result.value, result.message)
          }
        }
      } catch (err) {
        console.error(`[alert-engine] rule "${rule.name}" eval error:`, err)
      }
    }),
  )
}

// ── Main loop ─────────────────────────────────────────────────────────────────
console.log(`\n🔔  LogPulse Alert Engine — evaluating every ${EVAL_INTERVAL / 1000}s\n`)
void tick()
setInterval(() => void tick(), EVAL_INTERVAL)

// ── Graceful shutdown ─────────────────────────────────────────────────────────
process.on('SIGTERM', async () => {
  await pool.end()
  redis.disconnect()
  process.exit(0)
})
