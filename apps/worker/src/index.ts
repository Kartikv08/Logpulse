import 'dotenv/config'
import { Kafka } from 'kafkajs'
import { Queue, Worker } from 'bullmq'
import { Redis } from 'ioredis'
import { processLogJob } from './processors/log-processor.js'
import { getStats } from './clickhouse-writer.js'

// ── Redis (BullMQ) ────────────────────────────────────────────────────────────
const redis = process.env['REDIS_URL']
  ? new Redis(process.env['REDIS_URL'], { maxRetriesPerRequest: null }) // required for BullMQ
  : new Redis({
      host:                 process.env['REDIS_HOST'] ?? 'localhost',
      port:                 Number(process.env['REDIS_PORT'] ?? 6379),
      maxRetriesPerRequest: null,
    })

// ── BullMQ queue + workers ────────────────────────────────────────────────────
const QUEUE_NAME   = 'log-processing'
const CONCURRENCY  = Number(process.env['WORKER_CONCURRENCY'] ?? 100)

const logQueue = new Queue(QUEUE_NAME, {
  connection: redis,
  defaultJobOptions: {
    removeOnComplete: 500,
    removeOnFail:     200,
    attempts:         3,
    backoff: { type: 'exponential', delay: 1000 },
  },
})

// Spawn 4 BullMQ worker instances for parallelism
const workers = Array.from({ length: 4 }, (_, i) =>
  new Worker(QUEUE_NAME, processLogJob, {
    connection:  redis,
    concurrency: CONCURRENCY,
    name:        `worker-${i + 1}`,
  }),
)

workers.forEach((w, i) => {
  w.on('failed', (job, err) => {
    console.error(`[worker-${i + 1}] job ${job?.id} failed:`, err.message)
  })
})

console.log(`[bullmq] ${workers.length} workers running (concurrency: ${CONCURRENCY} each)`)

// ── Kafka consumer ────────────────────────────────────────────────────────────
const kafka = new Kafka({
  clientId: 'logpulse-worker',
  brokers:  (process.env['KAFKA_BROKERS'] ?? 'localhost:9092').split(','),
})

const consumer = kafka.consumer({
  groupId:          process.env['KAFKA_GROUP_ID'] ?? 'logpulse-workers',
  sessionTimeout:   30_000,
  heartbeatInterval: 3_000,
})

await consumer.connect()

// shared topic for all projects, partitioned by project_id — a regex
// subscription only matches topics that exist at subscribe() time, so a
// per-project topic naming scheme silently misses anything created later
await consumer.subscribe({
  topic: 'logs',
  fromBeginning: false,
})

await consumer.run({
  eachBatchAutoResolve: true,
  eachBatch: async ({ batch, resolveOffset, heartbeat }) => {
    const jobs = batch.messages
      .filter(m => m.value)
      .map(m => {
        try {
          return JSON.parse(m.value!.toString())
        } catch {
          return null
        }
      })
      .filter(Boolean)

    if (jobs.length > 0) {
      await logQueue.addBulk(
        jobs.map(data => ({ name: 'process-log', data }))
      )
    }

    // Commit offsets and heartbeat per message to avoid rebalance
    for (const msg of batch.messages) {
      resolveOffset(msg.offset)
      await heartbeat()
    }
  },
})

console.log(`[kafka] consumer subscribed to 'logs' topic`)

// ── Stats reporting ───────────────────────────────────────────────────────────
setInterval(() => {
  const chStats   = getStats()
  logQueue.getJobCounts('waiting', 'active', 'failed').then(counts => {
    console.log(
      `[stats] CH inserted=${chStats.totalInserted.toLocaleString()}` +
      ` buffer=${chStats.bufferSize}` +
      ` queue waiting=${counts.waiting} active=${counts.active} failed=${counts.failed}`
    )
  })
}, 30_000)

// ── Graceful shutdown ─────────────────────────────────────────────────────────
async function shutdown() {
  console.log('[worker] shutting down...')
  await consumer.disconnect()
  await Promise.all(workers.map(w => w.close()))
  await logQueue.close()
  redis.disconnect()
  process.exit(0)
}

process.on('SIGTERM', shutdown)
process.on('SIGINT',  shutdown)

console.log('\n⚙️   LogPulse Worker running\n')
