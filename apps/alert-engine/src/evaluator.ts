import { createClient } from '@clickhouse/client'
import pg from 'pg'
import type { AlertRule } from '@logpulse/shared-types'

// no ClickHouse configured — fall back to querying logs from Postgres
const usePostgres = !process.env['CLICKHOUSE_URL']

const ch = usePostgres ? null : createClient({
  url:      process.env['CLICKHOUSE_URL'] ?? 'http://localhost:8123',
  database: process.env['CLICKHOUSE_DB']  ?? 'logpulse',
  username: process.env['CLICKHOUSE_USER'] ?? 'logpulse',
  password: process.env['CLICKHOUSE_PASS'] ?? 'logpulse_dev',
  clickhouse_settings: { date_time_input_format: 'best_effort' },
})

const pgPool = usePostgres ? new pg.Pool({
  connectionString: process.env['POSTGRES_URL'] ?? 'postgres://logpulse:logpulse_dev@localhost:5432/logpulse',
}) : null

// best_effort input format only applies to INSERT, not WHERE comparisons
function dt(iso: string): string {
  return `parseDateTime64BestEffort('${iso}')`
}

async function countCh(conditions: string[]): Promise<number> {
  const rs = await ch!.query({
    query:  `SELECT count() AS cnt FROM logpulse.logs WHERE ${conditions.join(' AND ')}`,
    format: 'JSONEachRow',
  })
  const rows = await rs.json<{ cnt: number }>()
  return Number(rows[0]?.cnt ?? 0)
}

async function countPg(where: string, params: unknown[]): Promise<number> {
  const { rows } = await pgPool!.query<{ cnt: string }>(
    `SELECT count(*) AS cnt FROM logs WHERE ${where}`, params,
  )
  return Number(rows[0]?.cnt ?? 0)
}

export interface EvalResult {
  fired:   boolean
  value:   number
  message: string
}

export async function evaluateRule(rule: AlertRule): Promise<EvalResult> {
  switch (rule.conditionType) {
    case 'threshold':    return evalThreshold(rule)
    case 'change_rate':  return evalChangeRate(rule)
    case 'absence':      return evalAbsence(rule)
    default:             return { fired: false, value: 0, message: '' }
  }
}

// ── Threshold: count >= N in window ──────────────────────────────────────────
async function evalThreshold(rule: AlertRule): Promise<EvalResult> {
  const since = new Date(Date.now() - rule.windowSeconds * 1000).toISOString()

  let cnt: number
  if (usePostgres) {
    const params: unknown[] = [rule.projectId, since]
    const conditions = ['project_id = $1', 'timestamp >= $2']
    if (rule.level)   conditions.push(`level = $${params.push(rule.level)}`)
    if (rule.service) conditions.push(`service = $${params.push(rule.service)}`)
    cnt = await countPg(conditions.join(' AND '), params)
  } else {
    const conditions: string[] = [`project_id = '${rule.projectId}'`, `timestamp  >= ${dt(since)}`]
    if (rule.level)   conditions.push(`level   = '${rule.level}'`)
    if (rule.service) conditions.push(`service = '${rule.service}'`)
    cnt = await countCh(conditions)
  }

  const fired = cnt >= rule.threshold

  return {
    fired,
    value:   cnt,
    message: fired
      ? `${cnt} ${rule.level ?? 'log'} events in ${rule.windowSeconds}s` +
        (rule.service ? ` from ${rule.service}` : '') +
        ` (threshold: ${rule.threshold})`
      : '',
  }
}

// ── Change rate: error count rose by X% compared to previous window ──────────
async function evalChangeRate(rule: AlertRule): Promise<EvalResult> {
  const now     = Date.now()
  const currEnd = new Date(now).toISOString()
  const currSt  = new Date(now - rule.windowSeconds * 1000).toISOString()
  const prevSt  = new Date(now - rule.windowSeconds * 2000).toISOString()

  let curr: number, prev: number
  if (usePostgres) {
    const baseParams: unknown[] = [rule.projectId]
    const baseConditions = ['project_id = $1']
    if (rule.level)   baseConditions.push(`level = $${baseParams.push(rule.level)}`)
    if (rule.service) baseConditions.push(`service = $${baseParams.push(rule.service)}`)

    const currParams = [...baseParams, currSt, currEnd]
    const prevParams = [...baseParams, prevSt, currSt]
    const p = baseParams.length
    curr = await countPg([...baseConditions, `timestamp >= $${p + 1}`, `timestamp < $${p + 2}`].join(' AND '), currParams)
    prev = await countPg([...baseConditions, `timestamp >= $${p + 1}`, `timestamp < $${p + 2}`].join(' AND '), prevParams)
  } else {
    const baseConditions = [
      `project_id = '${rule.projectId}'`,
      rule.level   ? `level   = '${rule.level}'`   : '',
      rule.service ? `service = '${rule.service}'` : '',
    ].filter(Boolean)
    curr = await countCh([...baseConditions, `timestamp >= ${dt(currSt)}`, `timestamp < ${dt(currEnd)}`])
    prev = await countCh([...baseConditions, `timestamp >= ${dt(prevSt)}`, `timestamp < ${dt(currSt)}`])
  }

  if (prev === 0) return { fired: false, value: 0, message: '' }

  const change = ((curr - prev) / prev) * 100
  const fired  = change >= rule.threshold

  return {
    fired,
    value:   Math.round(change),
    message: fired
      ? `${rule.level ?? 'log'} count rose ${Math.round(change)}% vs previous window` +
        (rule.service ? ` (${rule.service})` : '')
      : '',
  }
}

// ── Absence: no logs at all in window ────────────────────────────────────────
async function evalAbsence(rule: AlertRule): Promise<EvalResult> {
  const since = new Date(Date.now() - rule.windowSeconds * 1000).toISOString()

  let cnt: number
  if (usePostgres) {
    const params: unknown[] = [rule.projectId, since]
    const conditions = ['project_id = $1', 'timestamp >= $2']
    if (rule.service) conditions.push(`service = $${params.push(rule.service)}`)
    cnt = await countPg(conditions.join(' AND '), params)
  } else {
    const conditions: string[] = [`project_id = '${rule.projectId}'`, `timestamp  >= ${dt(since)}`]
    if (rule.service) conditions.push(`service = '${rule.service}'`)
    cnt = await countCh(conditions)
  }

  const fired = cnt === 0

  return {
    fired,
    value:   cnt,
    message: fired
      ? `No logs from ${rule.service ?? 'any service'} in ${rule.windowSeconds}s — service may be down`
      : '',
  }
}
