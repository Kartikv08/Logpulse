import type { LogEntry, LogQuery, LogQueryResult, LogAggregationBucket } from '@logpulse/shared-types'
import { chQuery } from '../db/clickhouse.js'
import { pgQuery } from '../db/postgres.js'
import { cacheGet, cacheSet } from '../db/redis.js'

// no ClickHouse configured — fall back to storing/querying logs in Postgres
const usePostgres = !process.env['CLICKHOUSE_URL']

// ── Search logs ───────────────────────────────────────────────────────────────
export async function searchLogs(query: LogQuery): Promise<LogQueryResult> {
  return usePostgres ? searchLogsPg(query) : searchLogsCh(query)
}

async function searchLogsCh(query: LogQuery): Promise<LogQueryResult> {
  const {
    projectId,
    from = new Date(Date.now() - 3_600_000).toISOString(),
    to   = new Date().toISOString(),
    level,
    service,
    search,
    traceId,
    limit = 100,
    cursor,
  } = query

  const conditions: string[] = [
    `project_id = '${esc(projectId)}'`,
    `timestamp >= ${dt(from)}`,
    `timestamp <= ${dt(to)}`,
  ]

  if (level) {
    const levels = level.split(',').map(l => `'${esc(l.trim())}'`).join(',')
    conditions.push(`level IN (${levels})`)
  }
  if (service) {
    const svcs = service.split(',').map(s => `'${esc(s.trim())}'`).join(',')
    conditions.push(`service IN (${svcs})`)
  }
  if (search) {
    conditions.push(`positionCaseInsensitive(message, '${esc(search)}') > 0`)
  }
  if (traceId) {
    conditions.push(`trace_id = '${esc(traceId)}'`)
  }
  if (cursor) {
    conditions.push(`timestamp < ${dt(cursor)}`)
  }

  const where = conditions.join(' AND ')
  // aliasing to `timestamp` (same as the column) breaks the WHERE comparison above
  const sql = `
    SELECT
      id, project_id, toString(timestamp) AS ts_str,
      level, service, message, trace_id, span_id,
      user_id, fingerprint, geo_country, geo_city, host,
      duration_ms, meta
    FROM logpulse.logs
    WHERE ${where}
    ORDER BY timestamp DESC
    LIMIT ${Number(limit) + 1}
  `

  interface Row {
    id: string; project_id: string; ts_str: string
    level: string; service: string; message: string
    trace_id: string; span_id: string; user_id: string
    fingerprint: string; geo_country: string; geo_city: string
    host: string; duration_ms: number; meta: string
  }

  const rows = await chQuery<Row>(sql)
  const hasMore = rows.length > Number(limit)
  const entries = (hasMore ? rows.slice(0, -1) : rows).map(rowToEntry)
  const nextCursor = hasMore ? entries[entries.length - 1]?.timestamp : undefined

  return { entries, nextCursor, total: entries.length }
}

async function searchLogsPg(query: LogQuery): Promise<LogQueryResult> {
  const {
    projectId,
    from = new Date(Date.now() - 3_600_000).toISOString(),
    to   = new Date().toISOString(),
    level,
    service,
    search,
    traceId,
    limit = 100,
    cursor,
  } = query

  const conditions: string[] = ['project_id = $1', 'timestamp >= $2', 'timestamp <= $3']
  const params: unknown[] = [projectId, from, to]

  if (level) {
    const levels = level.split(',').map(l => l.trim())
    conditions.push(`level = ANY($${params.push(levels)})`)
  }
  if (service) {
    const svcs = service.split(',').map(s => s.trim())
    conditions.push(`service = ANY($${params.push(svcs)})`)
  }
  if (search) {
    conditions.push(`message ILIKE $${params.push(`%${search}%`)}`)
  }
  if (traceId) {
    conditions.push(`trace_id = $${params.push(traceId)}`)
  }
  if (cursor) {
    conditions.push(`timestamp < $${params.push(cursor)}`)
  }

  const rows = await pgQuery<any>(
    `SELECT id, project_id, to_char(timestamp,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ts_str,
            level, service, message, trace_id, span_id, user_id, fingerprint,
            geo_country, geo_city, host, duration_ms, meta
     FROM logs
     WHERE ${conditions.join(' AND ')}
     ORDER BY timestamp DESC
     LIMIT ${Number(limit) + 1}`,
    params,
  )

  const hasMore = rows.length > Number(limit)
  const entries = (hasMore ? rows.slice(0, -1) : rows).map(rowToEntry)
  const nextCursor = hasMore ? entries[entries.length - 1]?.timestamp : undefined

  return { entries, nextCursor, total: entries.length }
}

// ── Aggregated stats (cached) ─────────────────────────────────────────────────
export async function getLogStats(projectId: string, windowMinutes = 60): Promise<LogAggregationBucket[]> {
  const cacheKey = `log_stats:${projectId}:${windowMinutes}`
  const cached = await cacheGet<LogAggregationBucket[]>(cacheKey)
  if (cached) return cached

  const buckets = usePostgres
    ? await getLogStatsPg(projectId, windowMinutes)
    : await getLogStatsCh(projectId, windowMinutes)

  await cacheSet(cacheKey, buckets, 30)
  return buckets
}

async function getLogStatsCh(projectId: string, windowMinutes: number): Promise<LogAggregationBucket[]> {
  const from = new Date(Date.now() - windowMinutes * 60_000).toISOString()

  const sql = `
    SELECT
      toString(toStartOfFiveMinutes(timestamp)) AS ts,
      countIf(level = 'debug') AS debug,
      countIf(level = 'info')  AS info,
      countIf(level = 'warn')  AS warn,
      countIf(level = 'error') AS error,
      countIf(level = 'fatal') AS fatal,
      count() AS total
    FROM logpulse.logs
    WHERE project_id = '${esc(projectId)}' AND timestamp >= ${dt(from)}
    GROUP BY ts
    ORDER BY ts ASC
  `
  return chQuery<LogAggregationBucket>(sql)
}

async function getLogStatsPg(projectId: string, windowMinutes: number): Promise<LogAggregationBucket[]> {
  const from = new Date(Date.now() - windowMinutes * 60_000).toISOString()

  const rows = await pgQuery<any>(
    `SELECT to_char(to_timestamp(floor(extract(epoch FROM timestamp) / 300) * 300),'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS ts,
            count(*) FILTER (WHERE level = 'debug') AS debug,
            count(*) FILTER (WHERE level = 'info')  AS info,
            count(*) FILTER (WHERE level = 'warn')  AS warn,
            count(*) FILTER (WHERE level = 'error') AS error,
            count(*) FILTER (WHERE level = 'fatal') AS fatal,
            count(*) AS total
     FROM logs
     WHERE project_id = $1 AND timestamp >= $2
     GROUP BY ts
     ORDER BY ts ASC`,
    [projectId, from],
  )
  return rows.map((r: any) => ({
    ts: r.ts, debug: Number(r.debug), info: Number(r.info), warn: Number(r.warn),
    error: Number(r.error), fatal: Number(r.fatal), total: Number(r.total),
  }))
}

// ── Dashboard stats (cached 10s) ──────────────────────────────────────────────
export async function getDashboardStats(projectId: string) {
  const cacheKey = `dashboard:${projectId}`
  const cached = await cacheGet<Awaited<ReturnType<typeof buildDashboardResult>>>(cacheKey)
  if (cached) return cached

  const result = usePostgres ? await getDashboardStatsPg(projectId) : await getDashboardStatsCh(projectId)
  await cacheSet(cacheKey, result, 10)
  return result
}

async function getDashboardStatsCh(projectId: string) {
  const oneMinAgo = new Date(Date.now() -  60_000).toISOString()
  const twoMinAgo = new Date(Date.now() - 120_000).toISOString()

  const [curr, prev, topSvcs] = await Promise.all([
    chQuery<{ total: number; errors: number }>(`
      SELECT count() AS total, countIf(level IN ('error','fatal')) AS errors
      FROM logpulse.logs
      WHERE project_id = '${esc(projectId)}' AND timestamp >= ${dt(oneMinAgo)}
    `),
    chQuery<{ total: number; errors: number }>(`
      SELECT count() AS total, countIf(level IN ('error','fatal')) AS errors
      FROM logpulse.logs
      WHERE project_id = '${esc(projectId)}'
        AND timestamp >= ${dt(twoMinAgo)} AND timestamp < ${dt(oneMinAgo)}
    `),
    chQuery<{ service: string; count: number; errorCount: number }>(`
      SELECT service,
        count() AS count,
        countIf(level IN ('error','fatal')) AS errorCount
      FROM logpulse.logs
      WHERE project_id = '${esc(projectId)}' AND timestamp >= ${dt(oneMinAgo)}
      GROUP BY service
      ORDER BY count DESC
      LIMIT 5
    `),
  ])

  return buildDashboardResult(curr[0], prev[0], topSvcs)
}

async function getDashboardStatsPg(projectId: string) {
  const oneMinAgo = new Date(Date.now() -  60_000).toISOString()
  const twoMinAgo = new Date(Date.now() - 120_000).toISOString()

  const [curr, prev, topSvcs] = await Promise.all([
    pgQuery<{ total: string; errors: string }>(
      `SELECT count(*) AS total, count(*) FILTER (WHERE level IN ('error','fatal')) AS errors
       FROM logs WHERE project_id = $1 AND timestamp >= $2`,
      [projectId, oneMinAgo],
    ),
    pgQuery<{ total: string; errors: string }>(
      `SELECT count(*) AS total, count(*) FILTER (WHERE level IN ('error','fatal')) AS errors
       FROM logs WHERE project_id = $1 AND timestamp >= $2 AND timestamp < $3`,
      [projectId, twoMinAgo, oneMinAgo],
    ),
    pgQuery<{ service: string; count: string; errorcount: string }>(
      `SELECT service, count(*) AS count, count(*) FILTER (WHERE level IN ('error','fatal')) AS errorCount
       FROM logs WHERE project_id = $1 AND timestamp >= $2
       GROUP BY service ORDER BY count DESC LIMIT 5`,
      [projectId, oneMinAgo],
    ),
  ])

  const curr0 = curr[0] ? { total: Number(curr[0].total), errors: Number(curr[0].errors) } : undefined
  const prev0 = prev[0] ? { total: Number(prev[0].total), errors: Number(prev[0].errors) } : undefined
  const svcs = topSvcs.map(s => ({ service: s.service, count: Number(s.count), errorCount: Number(s.errorcount) }))

  return buildDashboardResult(curr0, prev0, svcs)
}

function buildDashboardResult(
  curr: { total: number; errors: number } | undefined,
  prev: { total: number; errors: number } | undefined,
  topServices: Array<{ service: string; count: number; errorCount: number }>,
) {
  const c = curr ?? { total: 0, errors: 0 }
  const p = prev ?? { total: 0, errors: 0 }
  const errorRate     = c.total > 0 ? parseFloat(((c.errors / c.total) * 100).toFixed(1)) : 0
  const prevErrorRate = p.total > 0 ? parseFloat(((p.errors / p.total) * 100).toFixed(1)) : 0

  return {
    eventsPerMin:      c.total,
    eventsPerMinDelta: c.total - p.total,
    errorRate,
    errorRateDelta: parseFloat((errorRate - prevErrorRate).toFixed(1)),
    kafkaLagMs: 0,   // filled in by the route handler from Redis
    activeAlerts: 0, // filled in by the route handler from Postgres
    topServices,
  }
}

// ── Error groups ──────────────────────────────────────────────────────────────
export async function getErrorGroups(projectId: string) {
  const cacheKey = `error_groups:${projectId}`
  const cached = await cacheGet(cacheKey)
  if (cached) return cached

  const rows = usePostgres ? await getErrorGroupsPg(projectId) : await getErrorGroupsCh(projectId)
  await cacheSet(cacheKey, rows, 60)
  return rows
}

async function getErrorGroupsCh(projectId: string) {
  const sql = `
    SELECT
      fingerprint,
      project_id,
      service,
      anyLast(message) AS message,
      anyLast(level)   AS level,
      toString(min(first_seen)) AS first_seen,
      toString(max(last_seen))  AS last_seen,
      sum(count) AS count
    FROM logpulse.error_groups
    WHERE project_id = '${esc(projectId)}'
    GROUP BY fingerprint, project_id, service
    ORDER BY count DESC
    LIMIT 50
  `
  return chQuery(sql)
}

async function getErrorGroupsPg(projectId: string) {
  return pgQuery<any>(
    `SELECT fingerprint, project_id, service,
            (array_agg(message ORDER BY timestamp DESC))[1] AS message,
            (array_agg(level ORDER BY timestamp DESC))[1] AS level,
            to_char(min(timestamp),'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS first_seen,
            to_char(max(timestamp),'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_seen,
            count(*) AS count
     FROM logs
     WHERE project_id = $1 AND fingerprint != ''
     GROUP BY fingerprint, project_id, service
     ORDER BY count DESC
     LIMIT 50`,
    [projectId],
  )
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function esc(s: string): string {
  return s.replace(/'/g, "''")
}

// best_effort input format only applies to INSERT, not WHERE comparisons
function dt(iso: string): string {
  return `parseDateTime64BestEffort('${esc(iso)}')`
}

function rowToEntry(row: any): LogEntry {
  return {
    id:          row.id,
    projectId:   row.project_id,
    timestamp:   row.ts_str,
    level:       row.level,
    service:     row.service,
    message:     row.message,
    traceId:     row.trace_id || undefined,
    spanId:      row.span_id  || undefined,
    userId:      row.user_id  || undefined,
    fingerprint: row.fingerprint || undefined,
    geoCountry:  row.geo_country || undefined,
    geoCity:     row.geo_city    || undefined,
    host:        row.host        || undefined,
    durationMs:  row.duration_ms || undefined,
    meta:        typeof row.meta === 'string' ? JSON.parse(row.meta) : (row.meta ?? {}),
  }
}
