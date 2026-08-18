import type { FastifyInstance } from 'fastify'
import { getDashboardStats } from '../services/log.service.js'
import { getEvents } from '../services/alert.service.js'
import { cacheGet, cacheSet } from '../db/redis.js'

export async function dashboardRoute(app: FastifyInstance) {

  // GET /v1/dashboard/stats
  app.get<{ Querystring: { projectId?: string } }>(
    '/stats', { onRequest: [app.authenticate] }, async (req) => {
      const projectId = req.query.projectId ?? 'proj_001'

      // Get stats from ClickHouse (via service cache)
      const stats = await getDashboardStats(projectId)

      // Merge Postgres alert count
      const events = await getEvents(projectId, 'open')
      stats.activeAlerts = events.length

      // Simulated Kafka lag (wire to real Kafka consumer group offsets later)
      const lagKey = `kafka_lag:${projectId}`
      let kafkaLag = await cacheGet<number>(lagKey)
      if (kafkaLag === null) {
        kafkaLag = Math.floor(Math.random() * 30) + 5
        await cacheSet(lagKey, kafkaLag, 15)
      }
      stats.kafkaLagMs = kafkaLag

      return { stats }
    },
  )

  // GET /v1/dashboard/overview — combined payload (one call for Angular)
  app.get<{ Querystring: { projectId?: string } }>(
    '/overview', { onRequest: [app.authenticate] }, async (req) => {
      const projectId = req.query.projectId ?? 'proj_001'
      const cacheKey  = `overview:${projectId}`
      const cached    = await cacheGet(cacheKey)
      if (cached) return cached

      const [stats, recentAlerts] = await Promise.all([
        getDashboardStats(projectId),
        getEvents(projectId, 'open'),
      ])
      stats.activeAlerts = recentAlerts.length

      const result = { stats, recentAlerts: recentAlerts.slice(0, 5) }
      await cacheSet(cacheKey, result, 10)
      return result
    },
  )
}
