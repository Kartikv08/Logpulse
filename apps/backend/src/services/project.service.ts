import type { Project, Organisation, User, OrgMembership } from '@logpulse/shared-types'
import { pgQuery, pgOne } from '../db/postgres.js'
import { cacheGet, cacheSet, cacheDel } from '../db/redis.js'

// ── Projects ──────────────────────────────────────────────────────────────────
export async function getProjects(orgId: string): Promise<Project[]> {
  const cacheKey = `projects:${orgId}`
  const cached = await cacheGet<Project[]>(cacheKey)
  if (cached) return cached

  const rows = await pgQuery<any>(
    `SELECT id, org_id, name, slug, environment, api_key, retention_days,
            to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
            to_char(updated_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
     FROM projects WHERE org_id = $1 ORDER BY created_at DESC`,
    [orgId],
  )
  const projects = rows.map(rowToProject)
  await cacheSet(cacheKey, projects, 120)
  return projects
}

export async function getProjectById(id: string): Promise<Project | null> {
  const cacheKey = `project:${id}`
  const cached = await cacheGet<Project>(cacheKey)
  if (cached) return cached

  const row = await pgOne<any>(
    `SELECT id, org_id, name, slug, environment, api_key, retention_days,
            to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
            to_char(updated_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
     FROM projects WHERE id = $1`,
    [id],
  )
  if (!row) return null
  const project = rowToProject(row)
  await cacheSet(cacheKey, project, 120)
  return project
}

export async function getProjectByApiKey(apiKey: string): Promise<Project | null> {
  const cacheKey = `project_key:${apiKey}`
  const cached = await cacheGet<Project>(cacheKey)
  if (cached) return cached

  const row = await pgOne<any>(
    `SELECT id, org_id, name, slug, environment, api_key, retention_days,
            to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
            to_char(updated_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
     FROM projects WHERE api_key = $1`,
    [apiKey],
  )
  if (!row) return null
  const project = rowToProject(row)
  await cacheSet(cacheKey, project, 300)
  return project
}

export async function createProject(data: {
  orgId: string
  name: string
  slug: string
  environment: string
  retentionDays?: number
}): Promise<Project> {
  const row = await pgOne<any>(
    `INSERT INTO projects (org_id, name, slug, environment, retention_days)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, org_id, name, slug, environment, api_key, retention_days,
               to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
               to_char(updated_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at`,
    [data.orgId, data.name, data.slug, data.environment, data.retentionDays ?? 30],
  )
  if (!row) throw new Error('Insert failed')
  await cacheDel(`projects:${data.orgId}`)
  return rowToProject(row)
}

export async function updateProject(id: string, data: Partial<Pick<Project, 'name' | 'retentionDays'>>): Promise<Project | null> {
  const sets: string[] = []
  const vals: unknown[] = []
  let i = 1
  if (data.name)          { sets.push(`name = $${i++}`);           vals.push(data.name) }
  if (data.retentionDays) { sets.push(`retention_days = $${i++}`); vals.push(data.retentionDays) }
  if (sets.length === 0)  return getProjectById(id)
  sets.push(`updated_at = now()`)
  vals.push(id)

  const row = await pgOne<any>(
    `UPDATE projects SET ${sets.join(', ')} WHERE id = $${i}
     RETURNING id, org_id, name, slug, environment, api_key, retention_days,
               to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
               to_char(updated_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at`,
    vals,
  )
  if (!row) return null
  await cacheDel(`project:${id}`)
  return rowToProject(row)
}

// ── Organisations ─────────────────────────────────────────────────────────────
export async function getOrgById(id: string): Promise<Organisation | null> {
  const row = await pgOne<any>(
    `SELECT id, name, slug, plan, to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
     FROM organisations WHERE id = $1`,
    [id],
  )
  if (!row) return null
  return { id: row.id, name: row.name, slug: row.slug, plan: row.plan, createdAt: row.created_at }
}

// ── API keys ──────────────────────────────────────────────────────────────────
export async function listApiKeys(projectId: string) {
  return pgQuery<any>(
    `SELECT id, project_id, name,
            substring(key_hash, 1, 8) || '…' AS key_preview,
            to_char(last_used, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_used,
            to_char(created_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
     FROM api_keys WHERE project_id = $1 ORDER BY created_at DESC`,
    [projectId],
  )
}

export async function createApiKey(projectId: string, name: string): Promise<{ id: string; key: string }> {
  const { randomBytes, createHash } = await import('crypto')
  const raw  = 'lp_' + randomBytes(24).toString('hex')
  const hash = createHash('sha256').update(raw).digest('hex')
  const row  = await pgOne<{ id: string }>(
    `INSERT INTO api_keys (project_id, name, key_hash) VALUES ($1, $2, $3) RETURNING id`,
    [projectId, name, hash],
  )
  return { id: row!.id, key: raw }
}

export async function revokeApiKey(id: string, projectId: string): Promise<void> {
  await pgQuery(`DELETE FROM api_keys WHERE id = $1 AND project_id = $2`, [id, projectId])
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function rowToProject(row: any): Project {
  return {
    id:            row.id,
    orgId:         row.org_id,
    name:          row.name,
    slug:          row.slug,
    environment:   row.environment,
    apiKey:        row.api_key,
    retentionDays: row.retention_days,
    createdAt:     row.created_at,
    updatedAt:     row.updated_at,
  }
}
