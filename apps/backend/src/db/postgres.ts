import pg from 'pg'
import type { QueryResultRow } from 'pg'

const { Pool } = pg

let _pool: pg.Pool | null = null

export function getPool(): pg.Pool {
  if (!_pool) {
    _pool = new Pool({
      connectionString: process.env['POSTGRES_URL'] ??
        'postgres://logpulse:logpulse_dev@localhost:5432/logpulse',
      max: 20,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    })

    _pool.on('error', (err) => {
      console.error('[pg] idle client error', err)
    })
  }
  return _pool
}

export async function pgQuery<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
  const { rows } = await getPool().query<T>(sql, params)
  return rows
}

export async function pgOne<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T | null> {
  const rows = await pgQuery<T>(sql, params)
  return rows[0] ?? null
}
