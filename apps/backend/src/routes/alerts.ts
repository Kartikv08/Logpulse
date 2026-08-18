import type { FastifyInstance } from 'fastify'
import type { AlertRule } from '@logpulse/shared-types'
import {
  getRules, createRule, updateRule, toggleRule, deleteRule,
  getEvents, patchEvent,
} from '../services/alert.service.js'

export async function alertsRoute(app: FastifyInstance) {

  // ── Events ──────────────────────────────────────────────────────────────────

  // GET /v1/alerts/events
  app.get<{ Querystring: { projectId?: string; status?: string } }>(
    '/events', { onRequest: [app.authenticate] }, async (req) => {
      const { projectId = 'proj_001', status } = req.query
      const events = await getEvents(projectId, status)
      return { events }
    },
  )

  // PATCH /v1/alerts/events/:id
  app.patch<{
    Params: { id: string }
    Body: { status: 'acknowledged' | 'resolved' | 'silenced'; projectId?: string }
  }>('/events/:id', { onRequest: [app.authenticate] }, async (req, reply) => {
    const projectId = req.body.projectId ?? (req.query as any).projectId ?? 'proj_001'
    const event = await patchEvent(req.params.id, projectId, req.body.status)
    if (!event) return reply.status(404).send({ error: 'Event not found' })
    return { event }
  })

  // ── Rules ───────────────────────────────────────────────────────────────────

  // GET /v1/alerts/rules
  app.get<{ Querystring: { projectId?: string } }>(
    '/rules', { onRequest: [app.authenticate] }, async (req) => {
      const rules = await getRules(req.query.projectId ?? 'proj_001')
      return { rules }
    },
  )

  // POST /v1/alerts/rules
  app.post<{ Body: Omit<AlertRule, 'id' | 'createdAt'> }>(
    '/rules', { onRequest: [app.authenticate] }, async (req, reply) => {
      const rule = await createRule(req.body)
      return reply.status(201).send({ rule })
    },
  )

  // PATCH /v1/alerts/rules/:id
  app.patch<{ Params: { id: string }; Body: Partial<AlertRule> & { projectId?: string } }>(
    '/rules/:id', { onRequest: [app.authenticate] }, async (req, reply) => {
      const projectId = req.body.projectId ?? 'proj_001'
      const rule = await updateRule(req.params.id, projectId, req.body)
      if (!rule) return reply.status(404).send({ error: 'Rule not found' })
      return { rule }
    },
  )

  // PATCH /v1/alerts/rules/:id/toggle
  app.patch<{ Params: { id: string }; Querystring: { projectId?: string } }>(
    '/rules/:id/toggle', { onRequest: [app.authenticate] }, async (req, reply) => {
      const rule = await toggleRule(req.params.id, req.query.projectId ?? 'proj_001')
      if (!rule) return reply.status(404).send({ error: 'Rule not found' })
      return { rule }
    },
  )

  // DELETE /v1/alerts/rules/:id
  app.delete<{ Params: { id: string }; Querystring: { projectId?: string } }>(
    '/rules/:id', { onRequest: [app.authenticate] }, async (req, reply) => {
      await deleteRule(req.params.id, req.query.projectId ?? 'proj_001')
      return reply.status(204).send()
    },
  )
}
