import { Redis } from 'ioredis'

let _redis: Redis | null = null
let _redisSub: Redis | null = null

function makeClient(): Redis {
  const opts = { maxRetriesPerRequest: null, enableReadyCheck: true, lazyConnect: false } as const
  // REDIS_URL covers managed providers (Upstash, Railway, etc.) that require
  // a password and TLS — a bare host/port pair can't express either.
  const url = process.env['REDIS_URL']
  if (url) return new Redis(url, opts)
  return new Redis({
    host: process.env['REDIS_HOST'] ?? 'localhost',
    port: Number(process.env['REDIS_PORT'] ?? 6379),
    ...opts,
  })
}

/** Shared Redis client (commands + BullMQ) */
export function getRedis(): Redis {
  if (!_redis) _redis = makeClient()
  return _redis
}

/** Dedicated subscriber client (blocking subscribe) */
export function getRedisSub(): Redis {
  if (!_redisSub) _redisSub = makeClient()
  return _redisSub
}

// ── Cache helpers ─────────────────────────────────────────────────────────────

export async function cacheGet<T>(key: string): Promise<T | null> {
  const val = await getRedis().get(key)
  if (!val) return null
  try { return JSON.parse(val) as T } catch { return null }
}

export async function cacheSet(key: string, value: unknown, ttlSeconds = 30): Promise<void> {
  await getRedis().set(key, JSON.stringify(value), 'EX', ttlSeconds)
}

export async function cacheDel(key: string): Promise<void> {
  await getRedis().del(key)
}

/** Publish a log entry to the live-tail channel */
export async function publishLog(projectId: string, payload: unknown): Promise<void> {
  await getRedis().publish(`logs:${projectId}`, JSON.stringify(payload))
}

/** Publish an alert event to the alerts channel */
export async function publishAlert(projectId: string, payload: unknown): Promise<void> {
  await getRedis().publish(`alerts:${projectId}`, JSON.stringify(payload))
}
