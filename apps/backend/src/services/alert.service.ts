import type { AlertRule, AlertEvent } from '@logpulse/shared-types'
import { pgQuery, pgOne } from '../db/postgres.js'
import { cacheGet, cacheSet, cacheDel, publishAlert } from '../db/redis.js'

// ── Alert Rules ───────────────────────────────────────────────────────────────
export async function getRules(projectId: string): Promise<AlertRule[]> {
  const cacheKey = `alert_rules:${projectId}`
  const cached = await cacheGet<AlertRule[]>(cacheKey)
  if (cached) return cached

  const rows = await pgQuery<any>(
    `SELECT id, project_id, name, severity, condition_type, window_seconds,
            threshold, level, service, enabled, channels,
            to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
     FROM alert_rules WHERE project_id = $1 ORDER BY created_at DESC`,
    [projectId],
  )
  const rules = rows.map(rowToRule)
  await cacheSet(cacheKey, rules, 60)
  return rules
}

export async function createRule(data: Omit<AlertRule, 'id' | 'createdAt'>): Promise<AlertRule> {
  const row = await pgOne<any>(
    `INSERT INTO alert_rules
       (project_id, name, severity, condition_type, window_seconds, threshold, level, service, enabled, channels)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING id, project_id, name, severity, condition_type, window_seconds,
               threshold, level, service, enabled, channels,
               to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at`,
    [
      data.projectId, data.name, data.severity, data.conditionType,
      data.windowSeconds, data.threshold, data.level ?? null,
      data.service ?? null, data.enabled, JSON.stringify(data.channels ?? []),
    ],
  )
  if (!row) throw new Error('Insert failed')
  await cacheDel(`alert_rules:${data.projectId}`)
  return rowToRule(row)
}

export async function updateRule(id: string, projectId: string, data: Partial<AlertRule>): Promise<AlertRule | null> {
  const sets: string[] = []
  const vals: unknown[] = []
  let i = 1
  const allowed = ['name','severity','condition_type','window_seconds','threshold','level','service','enabled','channels'] as const
  const fieldMap: Record<string, string> = {
    conditionType: 'condition_type', windowSeconds: 'window_seconds',
  }

  for (const [k, v] of Object.entries(data)) {
    const col = fieldMap[k] ?? k
    if (allowed.includes(col as any)) {
      sets.push(`${col} = $${i++}`)
      vals.push(col === 'channels' ? JSON.stringify(v) : v)
    }
  }
  if (sets.length === 0) return getRuleById(id)
  vals.push(id, projectId)

  const row = await pgOne<any>(
    `UPDATE alert_rules SET ${sets.join(', ')} WHERE id = $${i} AND project_id = $${i + 1}
     RETURNING id, project_id, name, severity, condition_type, window_seconds,
               threshold, level, service, enabled, channels,
               to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at`,
    vals,
  )
  if (!row) return null
  await cacheDel(`alert_rules:${projectId}`)
  return rowToRule(row)
}

export async function toggleRule(id: string, projectId: string): Promise<AlertRule | null> {
  const row = await pgOne<any>(
    `UPDATE alert_rules SET enabled = NOT enabled WHERE id = $1 AND project_id = $2
     RETURNING id, project_id, name, severity, condition_type, window_seconds,
               threshold, level, service, enabled, channels,
               to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at`,
    [id, projectId],
  )
  if (!row) return null
  await cacheDel(`alert_rules:${projectId}`)
  return rowToRule(row)
}

export async function deleteRule(id: string, projectId: string): Promise<void> {
  await pgQuery(`DELETE FROM alert_rules WHERE id = $1 AND project_id = $2`, [id, projectId])
  await cacheDel(`alert_rules:${projectId}`)
}

export async function getRuleById(id: string): Promise<AlertRule | null> {
  const row = await pgOne<any>(
    `SELECT id, project_id, name, severity, condition_type, window_seconds,
            threshold, level, service, enabled, channels,
            to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
     FROM alert_rules WHERE id = $1`,
    [id],
  )
  return row ? rowToRule(row) : null
}

// ── Alert Events ──────────────────────────────────────────────────────────────
export async function getEvents(projectId: string, status?: string): Promise<AlertEvent[]> {
  const params: unknown[] = [projectId]
  let sql = `
    SELECT id, rule_id, rule_name, project_id, severity, service, message,
           status, value,
           to_char(fired_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS fired_at,
           to_char(resolved_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS resolved_at
    FROM alert_events WHERE project_id = $1`
  if (status) { sql += ` AND status = $2`; params.push(status) }
  sql += ` ORDER BY fired_at DESC LIMIT 100`

  const rows = await pgQuery<any>(sql, params)
  return rows.map(rowToEvent)
}

export async function patchEvent(id: string, projectId: string, status: AlertEvent['status']): Promise<AlertEvent | null> {
  const row = await pgOne<any>(
    `UPDATE alert_events
     SET status = $1, resolved_at = CASE WHEN $1 = 'resolved' THEN now() ELSE resolved_at END
     WHERE id = $2 AND project_id = $3
     RETURNING id, rule_id, rule_name, project_id, severity, service, message,
               status, value,
               to_char(fired_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS fired_at,
               to_char(resolved_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS resolved_at`,
    [status, id, projectId],
  )
  return row ? rowToEvent(row) : null
}

export async function fireAlert(rule: AlertRule, value: number, message: string): Promise<AlertEvent> {
  const row = await pgOne<any>(
    `INSERT INTO alert_events (rule_id, rule_name, project_id, severity, service, message, value)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING id, rule_id, rule_name, project_id, severity, service, message,
               status, value,
               to_char(fired_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS fired_at,
               to_char(resolved_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS resolved_at`,
    [rule.id, rule.name, rule.projectId, rule.severity, rule.service ?? 'all', message, value],
  )
  const event = rowToEvent(row!)
  // Broadcast via Redis pub/sub → WebSocket
  await publishAlert(rule.projectId, { type: 'alert', data: event })
  return event
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function rowToRule(row: any): AlertRule {
  return {
    id:             row.id,
    projectId:      row.project_id,
    name:           row.name,
    severity:       row.severity,
    conditionType:  row.condition_type,
    windowSeconds:  row.window_seconds,
    threshold:      Number(row.threshold),
    level:          row.level ?? undefined,
    service:        row.service ?? undefined,
    enabled:        row.enabled,
    channels:       typeof row.channels === 'string' ? JSON.parse(row.channels) : (row.channels ?? []),
    createdAt:      row.created_at,
  }
}

function rowToEvent(row: any): AlertEvent {
  return {
    id:          row.id,
    ruleId:      row.rule_id,
    ruleName:    row.rule_name,
    projectId:   row.project_id,
    severity:    row.severity,
    service:     row.service,
    message:     row.message,
    status:      row.status,
    value:       Number(row.value),
    firedAt:     row.fired_at,
    resolvedAt:  row.resolved_at ?? undefined,
  }
}
