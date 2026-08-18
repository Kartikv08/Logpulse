import type { FastifyInstance } from 'fastify'
import type { SavedSearch, LogQuery } from '@logpulse/shared-types'
import { pgQuery, pgOne } from '../db/postgres.js'
import { randomUUID } from 'crypto'

export async function searchRoute(app: FastifyInstance) {

  // GET /v1/search/saved — list saved searches
  app.get<{ Querystring: { projectId?: string } }>(
    '/saved', { onRequest: [app.authenticate] }, async (req) => {
      const { userId } = req.user as { userId: string }
      const { projectId = 'proj_001' } = req.query
      const rows = await pgQuery<any>(
        `SELECT id, project_id, user_id, name, query,
                to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
         FROM saved_searches WHERE project_id = $1 AND user_id = $2
         ORDER BY created_at DESC`,
        [projectId, userId],
      )
      return { searches: rows.map(r => ({ ...r, query: typeof r.query === 'string' ? JSON.parse(r.query) : r.query })) }
    },
  )

  // POST /v1/search/saved — save a search
  app.post<{ Body: { projectId: string; name: string; query: LogQuery } }>(
    '/saved', { onRequest: [app.authenticate] }, async (req, reply) => {
      const { userId } = req.user as { userId: string }
      const { projectId, name, query } = req.body
      const row = await pgOne<any>(
        `INSERT INTO saved_searches (id, project_id, user_id, name, query)
         VALUES ($1,$2,$3,$4,$5)
         RETURNING id, project_id, user_id, name, query,
                   to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at`,
        [randomUUID(), projectId, userId, name, JSON.stringify(query)],
      )
      return reply.status(201).send({ search: row })
    },
  )

  // DELETE /v1/search/saved/:id
  app.delete<{ Params: { id: string } }>(
    '/saved/:id', { onRequest: [app.authenticate] }, async (req, reply) => {
      const { userId } = req.user as { userId: string }
      await pgQuery(`DELETE FROM saved_searches WHERE id = $1 AND user_id = $2`, [req.params.id, userId])
      return reply.status(204).send()
    },
  )
}
