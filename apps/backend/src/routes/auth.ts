import type { FastifyInstance } from 'fastify'
import {
  loginUser, registerUser, getUserById, getUserOrg, getUserByEmail,
  createVerificationCode, verifyEmailCode,
} from '../services/auth.service.js'
import { getOrgById } from '../services/project.service.js'

const isDev = process.env['NODE_ENV'] !== 'production'

export async function authRoute(app: FastifyInstance) {

  // POST /v1/auth/login
  app.post<{ Body: { email: string; password: string } }>('/login', {
    schema: {
      body: {
        type: 'object', required: ['email', 'password'],
        properties: { email: { type: 'string', format: 'email' }, password: { type: 'string', minLength: 1 } },
      },
    },
  }, async (req, reply) => {
    const result = await loginUser(req.body.email, req.body.password)
    if (result.status === 'invalid') return reply.status(401).send({ error: 'Invalid credentials' })
    if (result.status === 'unverified') {
      return reply.status(403).send({ error: 'Email not verified', requiresVerification: true })
    }

    const { user } = result
    const orgId = await getUserOrg(user.id)
    const org = orgId ? await getOrgById(orgId) : null
    const token = app.jwt.sign({ userId: user.id, orgId: orgId ?? '', email: user.email })
    return { token, user, org }
  })

  // POST /v1/auth/register
  app.post<{
    Body: { email: string; name: string; password: string; orgName: string }
  }>('/register', async (req, reply) => {
    try {
      const { user } = await registerUser(req.body)
      const code = await createVerificationCode(user.id)
      return reply.status(201).send({
        user,
        requiresVerification: true,
        devCode: isDev ? code : undefined, // no email provider yet, so return the code directly in dev
      })
    } catch (e: any) {
      if (e.code === '23505') return reply.status(409).send({ error: 'Email already in use' })
      throw e
    }
  })

  // POST /v1/auth/verify-email
  app.post<{ Body: { email: string; code: string } }>('/verify-email', {
    schema: {
      body: {
        type: 'object', required: ['email', 'code'],
        properties: { email: { type: 'string', format: 'email' }, code: { type: 'string', minLength: 6, maxLength: 6 } },
      },
    },
  }, async (req, reply) => {
    const user = await verifyEmailCode(req.body.email, req.body.code)
    if (!user) return reply.status(400).send({ error: 'Invalid or expired code' })

    const orgId = await getUserOrg(user.id)
    const org = orgId ? await getOrgById(orgId) : null
    const token = app.jwt.sign({ userId: user.id, orgId: orgId ?? '', email: user.email })
    return { token, user, org }
  })

  // POST /v1/auth/resend-code
  app.post<{ Body: { email: string } }>('/resend-code', {
    schema: {
      body: {
        type: 'object', required: ['email'],
        properties: { email: { type: 'string', format: 'email' } },
      },
    },
  }, async (req, reply) => {
    const user = await getUserByEmail(req.body.email)
    if (!user) return reply.status(404).send({ error: 'No account with that email' })
    if (user.emailVerified) return reply.status(400).send({ error: 'Email is already verified' })

    const code = await createVerificationCode(user.id)
    return { requiresVerification: true, devCode: isDev ? code : undefined }
  })

  // GET /v1/auth/me
  app.get('/me', { onRequest: [app.authenticate] }, async (req) => {
    const { userId } = req.user as { userId: string }
    const user = await getUserById(userId)
    if (!user) return { user: null, org: null }
    const orgId = await getUserOrg(userId)
    const org = orgId ? await getOrgById(orgId) : null
    return { user, org }
  })

  // POST /v1/auth/refresh
  app.post('/refresh', { onRequest: [app.authenticate] }, async (req) => {
    const payload = req.user as { userId: string; orgId: string; email: string }
    const token = app.jwt.sign(payload)
    return { token }
  })
}
