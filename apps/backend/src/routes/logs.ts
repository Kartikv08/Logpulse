import type { FastifyInstance } from 'fastify'
import type { LogIngestionPayload } from '@logpulse/shared-types'
import { searchLogs, getLogStats, getErrorGroups } from '../services/log.service.js'
import { sendToKafka } from '../db/kafka.js'
import { pgQuery } from '../db/postgres.js'
import { getProjectByApiKey } from '../services/project.service.js'
import { publishLog } from '../db/redis.js'
import { randomUUID, createHash } from 'crypto'

const usePostgres = !process.env['CLICKHOUSE_URL']

export async function logsRoute(app: FastifyInstance) {

  // GET /v1/logs — search with filters
  app.get<{
    Querystring: {
      projectId?: string; level?: string; service?: string
      search?: string; traceId?: string; from?: string; to?: string
      limit?: string; cursor?: string
    }
  }>('/', { onRequest: [app.authenticate] }, async (req) => {
    const { projectId = 'proj_001', limit, ...rest } = req.query
    return searchLogs({ projectId, limit: Number(limit ?? 100), ...rest })
  })

  // GET /v1/logs/stats — volume buckets (cached)
  app.get<{ Querystring: { projectId?: string; windowMinutes?: string } }>(
    '/stats', { onRequest: [app.authenticate] }, async (req) => {
      const { projectId = 'proj_001', windowMinutes = '60' } = req.query
      const buckets = await getLogStats(projectId, Number(windowMinutes))
      return { buckets }
    },
  )

  // GET /v1/logs/errors — error fingerprint groups
  app.get<{ Querystring: { projectId?: string } }>(
    '/errors', { onRequest: [app.authenticate] }, async (req) => {
      const { projectId = 'proj_001' } = req.query
      const groups = await getErrorGroups(projectId)
      return { groups }
    },
  )

  // GET /v1/logs/trace/:traceId — all spans for a trace
  app.get<{ Params: { traceId: string }; Querystring: { projectId?: string } }>(
    '/trace/:traceId', { onRequest: [app.authenticate] }, async (req) => {
      const { projectId = 'proj_001' } = req.query
      const result = await searchLogs({ projectId, traceId: req.params.traceId, limit: 500 })
      return result
    },
  )

  // POST /v1/logs/ingest — SDK endpoint (API key auth, no JWT needed)
  app.post<{ Body: LogIngestionPayload }>('/ingest', {
    schema: {
      body: {
        type: 'object', required: ['service', 'logs'],
        properties: {
          service: { type: 'string', maxLength: 100 },
          logs: {
            type: 'array', maxItems: 10000,
            items: {
              type: 'object', required: ['level', 'message'],
              properties: {
                level:      { type: 'string', enum: ['debug','info','warn','error','fatal'] },
                message:    { type: 'string', maxLength: 8192 },
                ts:         { type: 'number' },
                durationMs: { type: 'number' },
                traceId:    { type: 'string' },
                userId:     { type: 'string' },
                meta:       { type: 'object' },
              },
            },
          },
        },
      },
    },
  }, async (req, reply) => {
    const apiKey = req.headers['x-api-key'] as string | undefined
    if (!apiKey) return reply.status(401).send({ error: 'Missing x-api-key header' })

    const project = await getProjectByApiKey(apiKey)
    if (!project) return reply.status(401).send({ error: 'Invalid API key' })
    const projectId = project.id

    const { service, logs } = req.body
    const enriched = logs.map(l => {
      const msg = l.message.slice(0, 100)
      const fingerprint = (l.level === 'error' || l.level === 'fatal')
        ? createHash('sha256').update(`${service}:${msg}`).digest('hex').slice(0, 16)
        : ''
      return {
        id:           randomUUID(),
        project_id:   projectId,
        service,
        level:        l.level,
        message:      l.message,
        timestamp:    l.ts ? new Date(l.ts).toISOString() : new Date().toISOString(),
        trace_id:     l.traceId ?? '',
        user_id:      l.userId  ?? '',
        fingerprint,
        duration_ms:  l.durationMs ?? 0,
        meta:         JSON.stringify(l.meta ?? {}),
      }
    })

    if (usePostgres) {
      await insertLogsPg(enriched)
    } else {
      try {
        await sendToKafka(projectId, enriched)
      } catch {
        // Kafka unreachable — logs won't be durably stored, but live tail still works below
      }
    }

    for (const e of enriched) {
      await publishLog(projectId, { type: 'log', data: e }).catch(() => {})
    }

    return reply.status(202).send({ accepted: enriched.length })
  })

  // GET /v1/logs/services — distinct service names
  app.get<{ Querystring: { projectId?: string } }>(
    '/services', { onRequest: [app.authenticate] }, async (req) => {
      const { projectId = 'proj_001' } = req.query

      if (usePostgres) {
        const rows = await pgQuery<{ service: string; count: string }>(
          `SELECT service, count(*) AS count FROM logs
           WHERE project_id = $1 AND timestamp >= now() - INTERVAL '24 hours'
           GROUP BY service ORDER BY count DESC`,
          [projectId],
        )
        return { services: rows.map(r => ({ service: r.service, count: Number(r.count) })) }
      }

      const { chQuery } = await import('../db/clickhouse.js')
      const rows = await chQuery<{ service: string; count: number }>(
        `SELECT service, count() AS count FROM logpulse.logs
         WHERE project_id = '${projectId}' AND timestamp >= now() - INTERVAL 24 HOUR
         GROUP BY service ORDER BY count DESC`
      )
      return { services: rows }
    },
  )
}

interface EnrichedLog {
  id: string; project_id: string; service: string; level: string; message: string
  timestamp: string; trace_id: string; user_id: string; fingerprint: string
  duration_ms: number; meta: string
}

const PG_INSERT_CHUNK = 500

async function insertLogsPg(entries: EnrichedLog[]): Promise<void> {
  const cols = ['id', 'project_id', 'service', 'level', 'message', 'timestamp', 'trace_id', 'user_id', 'fingerprint', 'duration_ms', 'meta']

  for (let start = 0; start < entries.length; start += PG_INSERT_CHUNK) {
    const chunk = entries.slice(start, start + PG_INSERT_CHUNK)
    const values: string[] = []
    const params: unknown[] = []

    chunk.forEach((e, i) => {
      const base = i * cols.length
      values.push(`(${cols.map((_, j) => `$${base + j + 1}`).join(',')})`)
      params.push(e.id, e.project_id, e.service, e.level, e.message, e.timestamp, e.trace_id, e.user_id, e.fingerprint, e.duration_ms, e.meta)
    })

    await pgQuery(`INSERT INTO logs (${cols.join(',')}) VALUES ${values.join(',')}`, params)
  }
}
