// ── Core log types ────────────────────────────────────────────────────────────
export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'fatal'

export interface LogEntry {
  id: string
  projectId: string
  timestamp: string
  level: LogLevel
  service: string
  message: string
  traceId?: string
  spanId?: string
  userId?: string
  fingerprint?: string     // error grouping hash
  geoCountry?: string
  geoCity?: string
  host?: string
  meta: Record<string, unknown>
  durationMs?: number
}

export interface LogQuery {
  projectId: string
  from?: string
  to?: string
  level?: string           // comma-separated
  service?: string         // comma-separated
  search?: string
  traceId?: string
  cursor?: string
  limit?: number
}

export interface LogQueryResult {
  entries: LogEntry[]
  nextCursor?: string
  total: number
}

export interface LogAggregationBucket {
  ts: string
  debug: number
  info: number
  warn: number
  error: number
  fatal: number
  total: number
}

// ── Project / Org ─────────────────────────────────────────────────────────────
export type Environment = 'production' | 'staging' | 'development'

export interface Organisation {
  id: string
  name: string
  slug: string
  plan: 'free' | 'pro' | 'enterprise'
  createdAt: string
}

export interface Project {
  id: string
  orgId: string
  name: string
  slug: string
  environment: Environment
  apiKey: string
  retentionDays: number
  createdAt: string
  updatedAt: string
}

// ── Users / RBAC ──────────────────────────────────────────────────────────────
export type UserRole = 'owner' | 'admin' | 'member' | 'viewer'

export interface User {
  id: string
  email: string
  name: string
  avatarUrl?: string
  createdAt: string
}

export interface OrgMembership {
  userId: string
  orgId: string
  role: UserRole
  joinedAt: string
}

// ── Alerts ────────────────────────────────────────────────────────────────────
export type AlertSeverity = 'critical' | 'high' | 'medium'
export type AlertStatus   = 'open' | 'acknowledged' | 'resolved' | 'silenced'

export interface AlertRule {
  id: string
  projectId: string
  name: string
  severity: AlertSeverity
  conditionType: 'threshold' | 'change_rate' | 'absence'
  windowSeconds: number
  threshold: number
  level?: LogLevel
  service?: string
  enabled: boolean
  channels: AlertChannel[]
  createdAt: string
}

export interface AlertChannel {
  type: 'slack' | 'email' | 'pagerduty' | 'webhook'
  config: Record<string, string>
}

export interface AlertEvent {
  id: string
  ruleId: string
  ruleName: string
  projectId: string
  severity: AlertSeverity
  service: string
  message: string
  status: AlertStatus
  value: number
  firedAt: string
  resolvedAt?: string
}

// ── Dashboard ─────────────────────────────────────────────────────────────────
export interface DashboardStats {
  eventsPerMin: number
  eventsPerMinDelta: number
  errorRate: number
  errorRateDelta: number
  kafkaLagMs: number
  activeAlerts: number
  topServices: Array<{ service: string; count: number; errorCount: number }>
}

// ── Error groups ──────────────────────────────────────────────────────────────
export interface ErrorGroup {
  fingerprint: string
  projectId: string
  service: string
  message: string
  count: number
  firstSeen: string
  lastSeen: string
  level: LogLevel
}

// ── Ingest payload ────────────────────────────────────────────────────────────
export interface LogIngestionPayload {
  service: string
  logs: Array<{
    level: LogLevel
    message: string
    ts?: number
    durationMs?: number
    traceId?: string
    userId?: string
    meta?: Record<string, unknown>
  }>
}

// ── WebSocket messages ────────────────────────────────────────────────────────
export interface WsSubscribeMessage {
  type: 'subscribe'
  projectId: string
  filters?: { level?: string; service?: string }
}

export interface WsLogMessage {
  type: 'log'
  data: LogEntry
}

export interface WsAlertMessage {
  type: 'alert'
  data: AlertEvent
}

export type WsMessage = WsSubscribeMessage | WsLogMessage | WsAlertMessage

// ── Saved search ──────────────────────────────────────────────────────────────
export interface SavedSearch {
  id: string
  projectId: string
  userId: string
  name: string
  query: LogQuery
  createdAt: string
}
