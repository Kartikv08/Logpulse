import { createHash } from 'crypto'

export interface RawLog {
  id: string
  project_id: string
  service: string
  level: string
  message: string
  timestamp: string
  trace_id: string
  user_id: string
  fingerprint: string
  duration_ms: number
  meta: string
}

export interface EnrichedLog extends RawLog {
  host: string
  geo_country: string
  geo_city: string
  span_id: string
}

/**
 * Enrich a raw log row parsed from Kafka.
 * In production: wire up MaxMind GeoIP, user-agent parsing, and
 * structured field extraction here.
 */
export function enrich(raw: RawLog): EnrichedLog {
  // Re-compute fingerprint if missing (shouldn't normally happen)
  let fingerprint = raw.fingerprint
  if (!fingerprint && (raw.level === 'error' || raw.level === 'fatal')) {
    fingerprint = createHash('sha256')
      .update(`${raw.service}:${raw.message.slice(0, 100)}`)
      .digest('hex')
      .slice(0, 16)
  }

  // Extract host from meta JSON (injected by SDK)
  let host = ''
  let geoCountry = ''
  let geoCity    = ''
  try {
    const meta = JSON.parse(raw.meta || '{}')
    host       = meta.host       ?? ''
    geoCountry = meta.geo_country ?? ''
    geoCity    = meta.geo_city    ?? ''
  } catch {}

  return {
    ...raw,
    fingerprint,
    host,
    geo_country: geoCountry,
    geo_city:    geoCity,
    span_id:     raw.trace_id ? `sp_${raw.id.slice(0, 8)}` : '',
  }
}
