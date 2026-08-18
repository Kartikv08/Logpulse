import { createClient } from '@clickhouse/client'

const ch = createClient({
  url:      process.env['CLICKHOUSE_URL'] ?? 'http://localhost:8123',
  database: process.env['CLICKHOUSE_DB']  ?? 'logpulse',
  username: process.env['CLICKHOUSE_USER'] ?? 'logpulse',
  password: process.env['CLICKHOUSE_PASS'] ?? 'logpulse_dev',
  clickhouse_settings: { date_time_input_format: 'best_effort' },
})

const BATCH_SIZE   = Number(process.env['BATCH_SIZE']    ?? 1000)
const FLUSH_MS     = Number(process.env['BATCH_FLUSH_MS'] ?? 500)

let buffer: Record<string, unknown>[] = []
let flushTimer: NodeJS.Timeout | null = null
let totalInserted  = 0
let totalFailed    = 0

export async function writeLog(row: Record<string, unknown>): Promise<void> {
  buffer.push(row)
  if (buffer.length >= BATCH_SIZE) {
    await flush()
  } else if (!flushTimer) {
    flushTimer = setTimeout(() => void flush(), FLUSH_MS)
  }
}

async function flush(): Promise<void> {
  if (buffer.length === 0) return
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null }

  const batch = buffer.splice(0, BATCH_SIZE)
  try {
    await ch.insert({
      table:  'logs',
      values: batch,
      format: 'JSONEachRow',
    })
    totalInserted += batch.length
    if (totalInserted % 10_000 === 0) {
      console.log(`[clickhouse] inserted ${totalInserted.toLocaleString()} rows total`)
    }
  } catch (err) {
    totalFailed += batch.length
    console.error(`[clickhouse] insert failed (${batch.length} rows):`, err)
    // Re-queue on transient errors
    buffer.unshift(...batch)
  }
}

export function getStats() {
  return { totalInserted, totalFailed, bufferSize: buffer.length }
}

// Graceful shutdown flush
process.on('SIGTERM', () => void flush())
process.on('SIGINT',  () => void flush())
