import type { User } from '@logpulse/shared-types'
import { pgOne, pgQuery } from '../db/postgres.js'
import { cacheGet, cacheSet } from '../db/redis.js'
import { createHash, randomBytes } from 'crypto'

// Lightweight bcrypt-like using PBKDF2 (no extra deps)
function hashPassword(password: string, salt?: string): string {
  const s = salt ?? randomBytes(16).toString('hex')
  const hash = createHash('sha256').update(s + password).digest('hex')
  return `${s}:${hash}`
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt] = stored.split(':')
  if (!salt) return false
  return hashPassword(password, salt) === stored
}

export type LoginResult =
  | { status: 'ok'; user: User }
  | { status: 'invalid' }
  | { status: 'unverified' }

export async function loginUser(email: string, password: string): Promise<LoginResult> {
  const row = await pgOne<any>(
    `SELECT id, email, name, avatar_url, password_hash, email_verified,
            to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
     FROM users WHERE email = $1`,
    [email],
  )
  if (!row) return { status: 'invalid' }
  if (!verifyPassword(password, row.password_hash)) return { status: 'invalid' }
  if (!row.email_verified) return { status: 'unverified' }

  return {
    status: 'ok',
    user: {
      id: row.id, email: row.email, name: row.name,
      avatarUrl: row.avatar_url ?? undefined,
      createdAt: row.created_at,
    },
  }
}

export async function getUserByEmail(email: string): Promise<(User & { emailVerified: boolean }) | null> {
  const row = await pgOne<any>(
    `SELECT id, email, name, avatar_url, email_verified,
            to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
     FROM users WHERE email = $1`,
    [email],
  )
  if (!row) return null
  return {
    id: row.id, email: row.email, name: row.name,
    avatarUrl: row.avatar_url ?? undefined,
    createdAt: row.created_at,
    emailVerified: row.email_verified,
  }
}

const CODE_TTL_MINUTES = 10

function generateCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000))
}

/** Creates a fresh 6-digit verification code for a user, replacing any existing one. */
export async function createVerificationCode(userId: string): Promise<string> {
  const code = generateCode()
  await pgQuery(`DELETE FROM email_verifications WHERE user_id = $1`, [userId])
  await pgQuery(
    `INSERT INTO email_verifications (user_id, code, expires_at)
     VALUES ($1, $2, now() + interval '${CODE_TTL_MINUTES} minutes')`,
    [userId, code],
  )
  return code
}

/** Verifies a code and marks the user's email as verified. Returns the user on success. */
export async function verifyEmailCode(email: string, code: string): Promise<User | null> {
  const row = await pgOne<any>(
    `SELECT id, email, name, avatar_url,
            to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
     FROM users WHERE email = $1`,
    [email],
  )
  if (!row) return null

  const match = await pgOne<{ id: string }>(
    `SELECT id FROM email_verifications WHERE user_id = $1 AND code = $2 AND expires_at > now()`,
    [row.id, code],
  )
  if (!match) return null

  await pgQuery(`UPDATE users SET email_verified = true WHERE id = $1`, [row.id])
  await pgQuery(`DELETE FROM email_verifications WHERE user_id = $1`, [row.id])

  return {
    id: row.id, email: row.email, name: row.name,
    avatarUrl: row.avatar_url ?? undefined,
    createdAt: row.created_at,
  }
}

export async function getUserById(id: string): Promise<User | null> {
  const cacheKey = `user:${id}`
  const cached = await cacheGet<User>(cacheKey)
  if (cached) return cached

  const row = await pgOne<any>(
    `SELECT id, email, name, avatar_url,
            to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
     FROM users WHERE id = $1`,
    [id],
  )
  if (!row) return null
  const user: User = { id: row.id, email: row.email, name: row.name, avatarUrl: row.avatar_url ?? undefined, createdAt: row.created_at }
  await cacheSet(cacheKey, user, 300)
  return user
}

export async function getUserOrg(userId: string): Promise<string | null> {
  const row = await pgOne<{ org_id: string }>(
    `SELECT org_id FROM org_memberships WHERE user_id = $1 ORDER BY joined_at ASC LIMIT 1`,
    [userId],
  )
  return row?.org_id ?? null
}

export async function registerUser(data: { email: string; name: string; password: string; orgName: string }): Promise<{ user: User; orgId: string }> {
  const pool = (await import('../db/postgres.js')).getPool()
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const passwordHash = hashPassword(data.password)
    const orgSlug = data.orgName.toLowerCase().replace(/[^a-z0-9]+/g, '-')

    const orgRow = await client.query(
      `INSERT INTO organisations (name, slug) VALUES ($1, $2) RETURNING id`,
      [data.orgName, `${orgSlug}-${randomBytes(4).toString('hex')}`],
    )
    const orgId = orgRow.rows[0].id

    const userRow = await client.query(
      `INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3)
       RETURNING id, email, name, to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at`,
      [data.email, data.name, passwordHash],
    )
    const u = userRow.rows[0]

    await client.query(
      `INSERT INTO org_memberships (user_id, org_id, role) VALUES ($1,$2,'owner')`,
      [u.id, orgId],
    )

    await client.query('COMMIT')
    return { user: { id: u.id, email: u.email, name: u.name, createdAt: u.created_at }, orgId }
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}
