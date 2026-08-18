import type { FastifyInstance } from 'fastify'
import {
  getProjects, getProjectById, createProject,
  updateProject, listApiKeys, createApiKey, revokeApiKey,
} from '../services/project.service.js'
import { getUserOrg } from '../services/auth.service.js'

export async function projectsRoute(app: FastifyInstance) {

  // GET /v1/projects
  app.get('/', { onRequest: [app.authenticate] }, async (req) => {
    const { userId } = req.user as { userId: string }
    const orgId = await getUserOrg(userId) ?? 'org_001'
    const projects = await getProjects(orgId)
    return { projects }
  })

  // GET /v1/projects/:id
  app.get<{ Params: { id: string } }>('/:id', { onRequest: [app.authenticate] }, async (req, reply) => {
    const project = await getProjectById(req.params.id)
    if (!project) return reply.status(404).send({ error: 'Project not found' })
    return { project }
  })

  // POST /v1/projects
  app.post<{
    Body: { name: string; slug?: string; environment?: string; retentionDays?: number }
  }>('/', { onRequest: [app.authenticate] }, async (req, reply) => {
    const { userId } = req.user as { userId: string }
    const orgId = await getUserOrg(userId) ?? 'org_001'
    const { name, environment = 'production', retentionDays = 30 } = req.body
    const slug = (req.body.slug ?? name).toLowerCase().replace(/[^a-z0-9]+/g, '-')
    const project = await createProject({ orgId, name, slug, environment, retentionDays })
    return reply.status(201).send({ project })
  })

  // PATCH /v1/projects/:id
  app.patch<{
    Params: { id: string }
    Body: { name?: string; retentionDays?: number }
  }>('/:id', { onRequest: [app.authenticate] }, async (req, reply) => {
    const project = await updateProject(req.params.id, req.body)
    if (!project) return reply.status(404).send({ error: 'Not found' })
    return { project }
  })

  // ── API Keys ────────────────────────────────────────────────────────────────

  // GET /v1/projects/:id/api-keys
  app.get<{ Params: { id: string } }>(
    '/:id/api-keys', { onRequest: [app.authenticate] }, async (req) => {
      const keys = await listApiKeys(req.params.id)
      return { keys }
    },
  )

  // POST /v1/projects/:id/api-keys
  app.post<{ Params: { id: string }; Body: { name: string } }>(
    '/:id/api-keys', { onRequest: [app.authenticate] }, async (req, reply) => {
      const { id, key } = await createApiKey(req.params.id, req.body.name)
      return reply.status(201).send({
        message: 'Save this key — it will not be shown again',
        id, key,
      })
    },
  )

  // DELETE /v1/projects/:id/api-keys/:keyId
  app.delete<{ Params: { id: string; keyId: string } }>(
    '/:id/api-keys/:keyId', { onRequest: [app.authenticate] }, async (_req, reply) => {
      await revokeApiKey(_req.params.keyId, _req.params.id)
      return reply.status(204).send()
    },
  )
}
