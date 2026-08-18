#!/usr/bin/env node
// Fake service traffic for local testing — sends realistic log batches to
// the ingest gateway instead of one-off curl requests.
//
// Usage:
//   node scripts/simulate-traffic.mjs <apiKey> [--url http://localhost:3001] [--burst]
//
// --burst fires a spike of payment-api errors to trip the "Payment service
// errors" alert rule (10 errors/60s).

const apiKey = process.argv[2]
if (!apiKey) {
  console.error('Usage: node scripts/simulate-traffic.mjs <apiKey> [--url http://localhost:3001] [--burst]')
  console.error('Get an apiKey from Settings → Ingest & SDK after creating a project, or:')
  console.error('  POST /v1/projects (with your JWT) → response.project.apiKey')
  process.exit(1)
}

const urlFlagIdx = process.argv.indexOf('--url')
const ingestUrl = urlFlagIdx !== -1 ? process.argv[urlFlagIdx + 1] : 'http://localhost:3001'
const burst = process.argv.includes('--burst')

const SERVICES = {
  'checkout-api': {
    info: [
      () => `POST /v1/orders 201 created — order_id=ord_${rand(4)} total=$${(Math.random() * 200 + 10).toFixed(2)}`,
      () => `GET /v1/cart/${rand(6)} 200 — ${Math.floor(Math.random() * 5) + 1} items`,
    ],
    warn: [() => `Rate limit approaching: ${800 + Math.floor(Math.random() * 150)}/1000 req/min`],
    error: [() => `Stripe charge failed: card_declined — user_id=usr_${rand(5)}`],
  },
  'auth-service': {
    info: [() => `User login successful — usr_${rand(5)} via OAuth`],
    warn: [() => `JWT token expiring in 5 minutes for usr_${rand(5)}`],
    error: [() => `JWT verification failed: token expired — usr_${rand(5)}`],
  },
  'payment-api': {
    info: [() => `Payment captured — txn_${rand(6)} amount=$${(Math.random() * 300 + 5).toFixed(2)}`],
    warn: [() => `Retry attempt 2/3 for upstream payment call`],
    error: [() => `Connection timeout: upstream Stripe API did not respond in 5000ms`],
  },
  'order-service': {
    info: [() => `Order fulfilled — order_id=ord_${rand(4)}`],
    warn: [() => `Slow query detected: ${1000 + Math.floor(Math.random() * 800)}ms on orders table`],
    error: [() => `Database query exceeded 5000ms — rolling back transaction`],
  },
}

function rand(n) { return Math.random().toString(36).slice(2, 2 + n) }

function pickLevel() {
  const r = Math.random()
  return r < 0.06 ? 'error' : r < 0.15 ? 'warn' : 'info'
}

async function sendBatch(service, logs) {
  try {
    const res = await fetch(`${ingestUrl}/v1/ingest/logs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({ service, logs }),
    })
    if (!res.ok) {
      const body = await res.text()
      console.error(`[${service}] ${res.status} ${body}`)
      return false
    }
    return true
  } catch (e) {
    console.error(`[${service}] request failed:`, e.message)
    return false
  }
}

function makeLog(service) {
  const level = pickLevel()
  const pool = SERVICES[service][level] ?? SERVICES[service].info
  const message = pool[Math.floor(Math.random() * pool.length)]()
  return { level, message, durationMs: Math.floor(Math.random() * 400) + 8, traceId: `tr_${rand(8)}` }
}

async function tick() {
  const services = Object.keys(SERVICES)
  const service = services[Math.floor(Math.random() * services.length)]
  const batchSize = Math.floor(Math.random() * 3) + 1
  const logs = Array.from({ length: batchSize }, () => makeLog(service))
  const ok = await sendBatch(service, logs)
  if (ok) {
    process.stdout.write(`\r${new Date().toLocaleTimeString()} — sent ${batchSize} log(s) from ${service}     `)
  }
}

async function burstPaymentErrors() {
  console.log('\n\n💥 Bursting payment-api errors to trip the "Payment service errors" alert rule (10 errors/60s)...')
  const logs = Array.from({ length: 14 }, () => ({
    level: 'error',
    message: 'Stripe charge failures spiking — gateway returned 503',
    durationMs: 5000,
  }))
  await sendBatch('payment-api', logs)
  console.log('Sent 14 errors. Check Alerts within ~30s (alert-engine polls every 30s).\n')
}

console.log(`LogPulse traffic simulator`)
console.log(`  ingest: ${ingestUrl}/v1/ingest/logs`)
console.log(`  apiKey: ${apiKey.slice(0, 12)}…`)
console.log(`  Ctrl+C to stop\n`)

if (burst) await burstPaymentErrors()

setInterval(tick, 700)
