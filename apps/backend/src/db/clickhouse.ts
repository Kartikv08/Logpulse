import { createClient } from '@clickhouse/client'

let _client: ReturnType<typeof createClient> | null = null

export function getClickHouse() {
  if (!_client) {
    _client = createClient({
      url:      process.env['CLICKHOUSE_URL'] ?? 'http://localhost:8123',
      database: process.env['CLICKHOUSE_DB']  ?? 'logpulse',
      username: process.env['CLICKHOUSE_USER'] ?? 'logpulse',
      password: process.env['CLICKHOUSE_PASS'] ?? 'logpulse_dev',
      clickhouse_settings: {
        async_insert: 1,
        wait_for_async_insert: 0,
        date_time_input_format: 'best_effort',
      },
    })
  }
  return _client
}

export type CH = ReturnType<typeof getClickHouse>

/** Run a SELECT and return rows as typed objects */
export async function chQuery<T>(sql: string): Promise<T[]> {
  const ch = getClickHouse()
  const rs = await ch.query({ query: sql, format: 'JSONEachRow' })
  return rs.json<T>()
}

/** Run a raw command (INSERT / DDL) */
export async function chCommand(sql: string): Promise<void> {
  const ch = getClickHouse()
  await ch.command({ query: sql })
}
