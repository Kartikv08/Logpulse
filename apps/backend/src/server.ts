import 'dotenv/config'
import Fastify from 'fastify'
import cors        from '@fastify/cors'
import jwt         from '@fastify/jwt'
import rateLimit   from '@fastify/rate-limit'
import websocket   from '@fastify/websocket'
import authPlugin  from './plugins/auth.plugin.js'
import { logsRoute }      from './routes/logs.js'
import { projectsRoute }  from './routes/projects.js'
import { alertsRoute }    from './routes/alerts.js'
import { dashboardRoute } from './routes/dashboard.js'
import { authRoute }      from './routes/auth.js'
import { tracesRoute }    from './routes/traces.js'
import { searchRoute }    from './routes/search.js'
import { liveRoute }      from './routes/live.js'

const app = Fastify({
  logger: {
    level:     process.env['LOG_LEVEL'] ?? 'info',
    transport: { target: 'pino-pretty', options: { colorize: true } },
  },
  trustProxy: true,
})

// ── Plugins ───────────────────────────────────────────────────────────────────
await app.register(cors, {
  origin:  process.env['CORS_ORIGIN'] ?? 'http://localhost:4200',
  methods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS'],
})

await app.register(jwt, {
  secret: process.env['JWT_SECRET'] ?? 'logpulse_dev_secret_change_in_prod',
})

await app.register(rateLimit, { max: 1000, timeWindow: '1 minute' })

await app.register(websocket)

await app.register(authPlugin)

// ── Routes ────────────────────────────────────────────────────────────────────
await app.register(authRoute,     { prefix: '/v1/auth' })
await app.register(logsRoute,     { prefix: '/v1/logs' })
await app.register(projectsRoute, { prefix: '/v1/projects' })
await app.register(alertsRoute,   { prefix: '/v1/alerts' })
await app.register(dashboardRoute,{ prefix: '/v1/dashboard' })
await app.register(tracesRoute,   { prefix: '/v1/traces' })
await app.register(searchRoute,   { prefix: '/v1/search' })
await app.register(liveRoute,     { prefix: '/v1/live' })

// ── Health ────────────────────────────────────────────────────────────────────
app.get('/health', async () => ({
  status:  'ok',
  version: '0.2.0',
  ts:      new Date().toISOString(),
  services: {
    clickhouse: process.env['CLICKHOUSE_URL'] ?? 'http://localhost:8123',
    postgres:   process.env['POSTGRES_URL']   ? 'configured' : 'default',
    redis:      process.env['REDIS_HOST']     ?? 'localhost',
    kafka:      process.env['KAFKA_BROKERS']  ?? 'localhost:9092',
  },
}))

app.get('/', async () => ({
  name:    'LogPulse API',
  version: '0.2.0',
  routes: [
    'POST /v1/auth/register',
    'POST /v1/auth/verify-email',
    'POST /v1/auth/resend-code',
    'POST /v1/auth/login',
    'GET  /v1/auth/me',
    'POST /v1/auth/refresh',
    'GET  /v1/logs            ?projectId,level,service,search,traceId,from,to,limit,cursor',
    'POST /v1/logs/ingest',
    'GET  /v1/logs/stats      ?projectId,windowMinutes',
    'GET  /v1/logs/errors     ?projectId',
    'GET  /v1/logs/services   ?projectId',
    'GET  /v1/logs/trace/:id  ?projectId',
    'GET  /v1/projects',
    'POST /v1/projects',
    'GET  /v1/projects/:id',
    'PATCH /v1/projects/:id',
    'GET  /v1/projects/:id/api-keys',
    'POST /v1/projects/:id/api-keys',
    'DELETE /v1/projects/:id/api-keys/:keyId',
    'GET  /v1/alerts/events   ?projectId,status',
    'PATCH /v1/alerts/events/:id',
    'GET  /v1/alerts/rules    ?projectId',
    'POST /v1/alerts/rules',
    'PATCH /v1/alerts/rules/:id',
    'PATCH /v1/alerts/rules/:id/toggle',
    'DELETE /v1/alerts/rules/:id',
    'GET  /v1/dashboard/stats  ?projectId',
    'GET  /v1/dashboard/overview ?projectId',
    'GET  /v1/traces           ?projectId,service,limit',
    'GET  /v1/traces/:traceId  ?projectId',
    'GET  /v1/search/saved    ?projectId',
    'POST /v1/search/saved',
    'DELETE /v1/search/saved/:id',
    'WS  /v1/live/:projectId/tail',
  ],
}))

// ── Start ─────────────────────────────────────────────────────────────────────
const port = Number(process.env['PORT'] ?? 3000)
try {
  await app.listen({ port, host: '0.0.0.0' })
  console.log(`\n🚀  LogPulse API v0.2.0  →  http://localhost:${port}\n`)
} catch (err) {
  app.log.error(err)
  process.exit(1)
}
