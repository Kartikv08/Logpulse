import type { Job } from 'bullmq'
import { enrich, type RawLog } from '../enrichers/enricher.js'
import { writeLog } from '../clickhouse-writer.js'

export async function processLogJob(job: Job<RawLog>): Promise<void> {
  const enriched = enrich(job.data)
  await writeLog({
    id:          enriched.id,
    project_id:  enriched.project_id,
    timestamp:   enriched.timestamp,
    level:       enriched.level,
    service:     enriched.service,
    message:     enriched.message,
    trace_id:    enriched.trace_id,
    span_id:     enriched.span_id,
    user_id:     enriched.user_id,
    fingerprint: enriched.fingerprint,
    geo_country: enriched.geo_country,
    geo_city:    enriched.geo_city,
    host:        enriched.host,
    duration_ms: enriched.duration_ms,
    meta:        enriched.meta,
  })
}
