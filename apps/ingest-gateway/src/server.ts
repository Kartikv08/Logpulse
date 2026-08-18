import 'dotenv/config'
import Fastify from 'fastify'
import cors     from '@fastify/cors'
import compress from '@fastify/compress'
import rateLimit from '@fastify/rate-limit'
import { Kafka, CompressionTypes } from 'kafkajs'
import { Redis } from 'ioredis'
import pg from 'pg'
import { randomUUID, createHash } from 'crypto'
import type { LogIngestionPayload } from '@logpulse/shared-types'

// ── Infrastructure clients ────────────────────────────────────────────────────
const kafka = new Kafka({
  clientId: 'logpulse-ingest',
  brokers:  (process.env['KAFKA_BROKERS'] ?? 'localhost:9092').split(','),
  retry:    { retries: 3 },
})
const producer = kafka.producer({ idempotent: true })
await producer.connect()

const redis = process.env['REDIS_URL']
  ? new Redis(process.env['REDIS_URL'], { maxRetriesPerRequest: 3 })
  : new Redis({
      host:                 process.env['REDIS_HOST'] ?? 'localhost',
      port:                 Number(process.env['REDIS_PORT'] ?? 6379),
      maxRetriesPerRequest: 3,
    })

const pgPool = new pg.Pool({
  connectionString: process.env['POSTGRES_URL'] ??
    'postgres://logpulse:logpulse_dev@localhost:5432/logpulse',
})

// ── API key validation (Redis cache → PG) ─────────────────────────────────────
async function resolveProjectId(apiKey: string): Promise<string | null> {
  const cacheKey = `apikey:${apiKey}`
  const cached   = await redis.get(cacheKey)
  if (cached) return cached

  const { rows } = await pgPool.query<{ id: string }>(
    `SELECT id FROM projects WHERE api_key = $1 LIMIT 1`, [apiKey],
  )
  if (!rows[0]) return null
  await redis.set(cacheKey, rows[0].id, 'EX', 300)
  return rows[0].id
}

// ── Fastify app ───────────────────────────────────────────────────────────────
const app = Fastify({
  logger:     { level: process.env['LOG_LEVEL'] ?? 'info', transport: { target: 'pino-pretty' } },
  trustProxy: true,
})

await app.register(compress)
await app.register(cors, { origin: '*' })
await app.register(rateLimit, {
  max:         10_000,
  timeWindow:  '1 minute',
  keyGenerator: (req) => (req.headers['x-api-key'] as string) ?? req.ip,
})

// ── POST /v1/ingest/logs ─────────────────────────────────────────────────────
app.post<{ Body: LogIngestionPayload }>('/v1/ingest/logs', {
  schema: {
    body: {
      type: 'object', required: ['service', 'logs'],
      properties: {
        service: { type: 'string', maxLength: 100 },
        logs:    {
          type: 'array', minItems: 1, maxItems: 10_000,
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

  const projectId = await resolveProjectId(apiKey)
  if (!projectId) return reply.status(401).send({ error: 'Invalid API key' })

  const { service, logs } = req.body

  const messages = logs.map(l => {
    const fingerprint = (l.level === 'error' || l.level === 'fatal')
      ? createHash('sha256').update(`${service}:${l.message.slice(0, 100)}`).digest('hex').slice(0, 16)
      : ''

    return {
      key:   projectId,
      value: JSON.stringify({
        id:          randomUUID(),
        project_id:  projectId,
        service,
        level:       l.level,
        message:     l.message,
        timestamp:   l.ts ? new Date(l.ts).toISOString() : new Date().toISOString(),
        trace_id:    l.traceId    ?? '',
        user_id:     l.userId     ?? '',
        fingerprint,
        duration_ms: l.durationMs ?? 0,
        meta:        JSON.stringify(l.meta ?? {}),
      }),
    }
  })

  // shared topic, partitioned by project_id — see worker/src/index.ts
  await producer.send({
    topic:       'logs',
    messages,
    compression: CompressionTypes.LZ4,
  })

  // Publish to Redis for live tail
  const pipeline = redis.pipeline()
  for (const m of messages) {
    pipeline.publish(`logs:${projectId}`, m.value)
  }
  await pipeline.exec()

  return reply.status(202).send({ accepted: messages.length })
})

app.get('/health', async () => ({ status: 'ok', service: 'ingest-gateway', ts: new Date().toISOString() }))

// ── Start ─────────────────────────────────────────────────────────────────────
const port = Number(process.env['PORT'] ?? 3001)
await app.listen({ port, host: '0.0.0.0' })
console.log(`\n📥  Ingest Gateway →  http://localhost:${port}\n`)
