import type { FastifyInstance } from 'fastify'
import { chQuery } from '../db/clickhouse.js'
import { pgQuery } from '../db/postgres.js'

const usePostgres = !process.env['CLICKHOUSE_URL']

export async function tracesRoute(app: FastifyInstance) {

  // GET /v1/traces — list recent traces
  app.get<{ Querystring: { projectId?: string; service?: string; limit?: string } }>(
    '/', { onRequest: [app.authenticate] }, async (req) => {
      const { projectId = 'proj_001', service, limit = '50' } = req.query

      if (usePostgres) {
        const params: unknown[] = [projectId]
        const svcFilter = service ? `AND service = $${params.push(service)}` : ''
        const rows = await pgQuery<any>(
          `SELECT trace_id,
                  service,
                  to_char(min(timestamp),'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS min_ts,
                  to_char(max(timestamp),'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS max_ts,
                  count(*) AS span_count,
                  count(*) FILTER (WHERE level IN ('error','fatal')) AS has_error,
                  max(duration_ms) AS duration_ms
           FROM logs
           WHERE project_id = $1 AND trace_id != '' ${svcFilter}
             AND timestamp >= now() - INTERVAL '1 hour'
           GROUP BY trace_id, service
           ORDER BY min_ts DESC
           LIMIT ${Number(limit)}`,
          params,
        )
        return { traces: rows }
      }

      const svcFilter = service ? `AND service = '${service}'` : ''
      const rows = await chQuery<{
        trace_id: string; service: string
        min_ts: string; max_ts: string
        span_count: number; has_error: number; duration_ms: number
      }>(`
        SELECT
          trace_id,
          service,
          toString(min(timestamp)) AS min_ts,
          toString(max(timestamp)) AS max_ts,
          count() AS span_count,
          countIf(level IN ('error','fatal')) AS has_error,
          max(duration_ms) AS duration_ms
        FROM logpulse.logs
        WHERE project_id = '${projectId}'
          AND trace_id != ''
          ${svcFilter}
          AND timestamp >= now() - INTERVAL 1 HOUR
        GROUP BY trace_id, service
        ORDER BY min_ts DESC
        LIMIT ${Number(limit)}
      `)
      return { traces: rows }
    },
  )

  // GET /v1/traces/:traceId — all spans for a trace
  app.get<{ Params: { traceId: string }; Querystring: { projectId?: string } }>(
    '/:traceId', { onRequest: [app.authenticate] }, async (req) => {
      const { projectId = 'proj_001' } = req.query

      if (usePostgres) {
        const rows = await pgQuery<any>(
          `SELECT id, to_char(timestamp,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS timestamp,
                  level, service, message, span_id, duration_ms, meta
           FROM logs
           WHERE project_id = $1 AND trace_id = $2
           ORDER BY timestamp ASC`,
          [projectId, req.params.traceId],
        )
        return { traceId: req.params.traceId, spans: rows }
      }

      const rows = await chQuery<any>(`
        SELECT id, toString(timestamp) AS timestamp, level, service,
               message, span_id, duration_ms, meta
        FROM logpulse.logs
        WHERE project_id = '${projectId}' AND trace_id = '${req.params.traceId}'
        ORDER BY timestamp ASC
      `)
      return { traceId: req.params.traceId, spans: rows }
    },
  )
}
