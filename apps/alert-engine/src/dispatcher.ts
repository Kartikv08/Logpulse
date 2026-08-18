import type { AlertRule, AlertEvent } from '@logpulse/shared-types'

export async function dispatch(rule: AlertRule, event: AlertEvent): Promise<void> {
  if (!rule.channels || rule.channels.length === 0) return

  await Promise.allSettled(
    rule.channels.map(ch => {
      switch (ch.type) {
        case 'slack': return sendSlack(ch.config, rule, event)
        case 'webhook': return sendWebhook(ch.config, rule, event)
        case 'email': return sendEmail(ch.config, rule, event)
        case 'pagerduty': return sendPagerDuty(ch.config, rule, event)
        default: return Promise.resolve()
      }
    }),
  )
}

// ── Slack ─────────────────────────────────────────────────────────────────────
async function sendSlack(
  config: Record<string, string>,
  rule: AlertRule,
  event: AlertEvent,
): Promise<void> {
  const url = config['webhookUrl']
  if (!url) return

  const color = rule.severity === 'critical' ? '#FF4444'
    : rule.severity === 'high' ? '#FFB800'
      : '#00D4FF'

  const body = {
    attachments: [{
      color,
      title: `🚨 [LogPulse] ${rule.name}`,
      text: event.message,
      fields: [
        { title: 'Severity', value: rule.severity.toUpperCase(), short: true },
        { title: 'Service', value: event.service, short: true },
        { title: 'Value', value: String(event.value), short: true },
        { title: 'Project', value: event.projectId, short: true },
      ],
      footer: 'LogPulse Alert Engine',
      ts: Math.floor(Date.now() / 1000),
    }],
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`Slack webhook failed: ${res.status}`)
  console.log(`[dispatch] Slack notified for rule "${rule.name}"`)
}

// ── Generic webhook ───────────────────────────────────────────────────────────
async function sendWebhook(
  config: Record<string, string>,
  rule: AlertRule,
  event: AlertEvent,
): Promise<void> {
  const url = config['url']
  if (!url) return

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-LogPulse-Signature': config['secret'] ?? '',
    },
    body: JSON.stringify({ rule, event, ts: new Date().toISOString() }),
  })
  if (!res.ok) throw new Error(`Webhook failed: ${res.status}`)
  console.log(`[dispatch] Webhook sent for rule "${rule.name}"`)
}

// ── Email (Resend / SendGrid stub) ────────────────────────────────────────────
async function sendEmail(
  config: Record<string, string>,
  rule: AlertRule,
  event: AlertEvent,
): Promise<void> {
  const apiKey = process.env['RESEND_API_KEY'] ?? config['apiKey']
  const to = config['to']
  if (!apiKey || !to) {
    console.log(`[dispatch] Email skipped (no RESEND_API_KEY or to address) — rule: "${rule.name}"`)
    return
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: 'alerts@logpulse.io',
      to: [to],
      subject: `[LogPulse ${rule.severity.toUpperCase()}] ${rule.name}`,
      html: `
        <h2 style="color:#FF4444">Alert: ${rule.name}</h2>
        <p><strong>Message:</strong> ${event.message}</p>
        <p><strong>Service:</strong> ${event.service}</p>
        <p><strong>Severity:</strong> ${rule.severity}</p>
        <p><strong>Value:</strong> ${event.value}</p>
        <p><strong>Fired at:</strong> ${event.firedAt}</p>
      `,
    }),
  })
  if (!res.ok) throw new Error(`Resend email failed: ${res.status}`)
  console.log(`[dispatch] Email sent to ${to} for rule "${rule.name}"`)
}

// ── PagerDuty Events API v2 ───────────────────────────────────────────────────
async function sendPagerDuty(
  config: Record<string, string>,
  rule: AlertRule,
  event: AlertEvent,
): Promise<void> {
  const routingKey = config['routingKey']
  if (!routingKey) return

  const severity = rule.severity === 'critical' ? 'critical'
    : rule.severity === 'high' ? 'error'
      : 'warning'

  const res = await fetch('https://events.pagerduty.com/v2/enqueue', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      routing_key: routingKey,
      event_action: 'trigger',
      dedup_key: `logpulse-${event.ruleId}-${event.id}`,
      payload: {
        summary: event.message,
        severity,
        source: event.service,
        component: event.projectId,
        custom_details: { value: event.value, rule: rule.name },
      },
    }),
  })
  if (!res.ok) throw new Error(`PagerDuty failed: ${res.status}`)
  console.log(`[dispatch] PagerDuty triggered for rule "${rule.name}"`)
}
