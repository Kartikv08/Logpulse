import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import fp from 'fastify-plugin'

declare module 'fastify' {
  interface FastifyInstance {
    authenticate(req: FastifyRequest, reply: FastifyReply): Promise<void>
  }
}

export default fp(async function authPlugin(app: FastifyInstance) {
  app.decorate('authenticate', async function (req: FastifyRequest, reply: FastifyReply) {
    try {
      await req.jwtVerify()
    } catch {
      await reply.status(401).send({ error: 'Unauthorized — provide a valid Bearer token' })
    }
  })
})
