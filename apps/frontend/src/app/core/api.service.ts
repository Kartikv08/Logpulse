import { Injectable } from '@angular/core'
import { HttpClient, HttpParams } from '@angular/common/http'
import { Observable } from 'rxjs'
import type {
  LogEntry, AlertEvent, AlertRule, DashboardStats,
  Project, SavedSearch, ErrorGroup,
} from '@logpulse/shared-types'
import { environment } from '../../environments/environment'

const BASE = environment.apiUrl

@Injectable({ providedIn: 'root' })
export class ApiService {
  constructor(private http: HttpClient) {}

  // ── Dashboard ──────────────────────────────────────────────────────────────
  getDashboardStats(projectId = 'proj_001'): Observable<{ stats: DashboardStats }> {
    return this.http.get<{ stats: DashboardStats }>(`${BASE}/v1/dashboard/stats`, { params: { projectId } })
  }

  getDashboardOverview(projectId = 'proj_001'): Observable<{ stats: DashboardStats; recentAlerts: AlertEvent[] }> {
    return this.http.get<any>(`${BASE}/v1/dashboard/overview`, { params: { projectId } })
  }

  // ── Logs ───────────────────────────────────────────────────────────────────
  getLogs(options: {
    projectId?: string; level?: string; service?: string
    search?: string; traceId?: string; from?: string; to?: string
    limit?: number; cursor?: string
  } = {}): Observable<{ entries: LogEntry[]; total: number; nextCursor?: string }> {
    let params = new HttpParams()
    Object.entries(options).forEach(([k, v]) => {
      if (v !== undefined && v !== '') params = params.set(k, String(v))
    })
    return this.http.get<any>(`${BASE}/v1/logs`, { params })
  }

  getLogStats(projectId = 'proj_001', windowMinutes = 60): Observable<{ buckets: any[] }> {
    return this.http.get<{ buckets: any[] }>(`${BASE}/v1/logs/stats`, {
      params: { projectId, windowMinutes: String(windowMinutes) },
    })
  }

  getErrorGroups(projectId = 'proj_001'): Observable<{ groups: ErrorGroup[] }> {
    return this.http.get<{ groups: ErrorGroup[] }>(`${BASE}/v1/logs/errors`, { params: { projectId } })
  }

  getServices(projectId = 'proj_001'): Observable<{ services: Array<{ service: string; count: number }> }> {
    return this.http.get<any>(`${BASE}/v1/logs/services`, { params: { projectId } })
  }

  getTrace(traceId: string, projectId = 'proj_001'): Observable<{ traceId: string; spans: LogEntry[] }> {
    return this.http.get<any>(`${BASE}/v1/logs/trace/${traceId}`, { params: { projectId } })
  }

  ingestLogs(service: string, logs: any[]): Observable<{ accepted: number }> {
    return this.http.post<{ accepted: number }>(`${BASE}/v1/logs/ingest`, { service, logs })
  }

  // ── Traces ─────────────────────────────────────────────────────────────────
  getTraces(projectId = 'proj_001', service?: string, limit = 50): Observable<{ traces: any[] }> {
    let params = new HttpParams().set('projectId', projectId).set('limit', String(limit))
    if (service) params = params.set('service', service)
    return this.http.get<{ traces: any[] }>(`${BASE}/v1/traces`, { params })
  }

  getTraceDetail(traceId: string, projectId = 'proj_001'): Observable<{ spans: any[] }> {
    return this.http.get<any>(`${BASE}/v1/traces/${traceId}`, { params: { projectId } })
  }

  // ── Projects ───────────────────────────────────────────────────────────────
  getProjects(): Observable<{ projects: Project[] }> {
    return this.http.get<{ projects: Project[] }>(`${BASE}/v1/projects`)
  }

  getProject(id: string): Observable<{ project: Project }> {
    return this.http.get<{ project: Project }>(`${BASE}/v1/projects/${id}`)
  }

  createProject(data: { name: string; environment?: string; retentionDays?: number }): Observable<{ project: Project }> {
    return this.http.post<{ project: Project }>(`${BASE}/v1/projects`, data)
  }

  updateProject(id: string, data: { name?: string; retentionDays?: number }): Observable<{ project: any }> {
    return this.http.patch<any>(`${BASE}/v1/projects/${id}`, data)
  }

  getApiKeys(projectId: string): Observable<{ keys: any[] }> {
    return this.http.get<{ keys: any[] }>(`${BASE}/v1/projects/${projectId}/api-keys`)
  }

  createApiKey(projectId: string, name: string): Observable<{ id: string; key: string; message: string }> {
    return this.http.post<any>(`${BASE}/v1/projects/${projectId}/api-keys`, { name })
  }

  revokeApiKey(projectId: string, keyId: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/v1/projects/${projectId}/api-keys/${keyId}`)
  }

  // ── Alerts ─────────────────────────────────────────────────────────────────
  getAlertEvents(projectId = 'proj_001', status?: string): Observable<{ events: AlertEvent[] }> {
    let params = new HttpParams().set('projectId', projectId)
    if (status) params = params.set('status', status)
    return this.http.get<{ events: AlertEvent[] }>(`${BASE}/v1/alerts/events`, { params })
  }

  patchAlertEvent(id: string, status: string, projectId = 'proj_001'): Observable<{ event: AlertEvent }> {
    return this.http.patch<{ event: AlertEvent }>(`${BASE}/v1/alerts/events/${id}`, { status, projectId })
  }

  acknowledgeAlert(id: string, projectId = 'proj_001'): Observable<{ event: AlertEvent }> { return this.patchAlertEvent(id, 'acknowledged', projectId) }
  resolveAlert(id: string, projectId = 'proj_001'): Observable<{ event: AlertEvent }> { return this.patchAlertEvent(id, 'resolved', projectId) }

  getAlertRules(projectId = 'proj_001'): Observable<{ rules: AlertRule[] }> {
    return this.http.get<{ rules: AlertRule[] }>(`${BASE}/v1/alerts/rules`, { params: { projectId } })
  }

  createAlertRule(rule: Omit<AlertRule, 'id' | 'createdAt'>): Observable<{ rule: AlertRule }> {
    return this.http.post<{ rule: AlertRule }>(`${BASE}/v1/alerts/rules`, rule)
  }

  updateAlertRule(id: string, data: Partial<AlertRule>): Observable<{ rule: AlertRule }> {
    return this.http.patch<{ rule: AlertRule }>(`${BASE}/v1/alerts/rules/${id}`, data)
  }

  toggleAlertRule(id: string, projectId = 'proj_001'): Observable<{ rule: AlertRule }> {
    return this.http.patch<{ rule: AlertRule }>(`${BASE}/v1/alerts/rules/${id}/toggle`, {}, { params: { projectId } })
  }

  deleteAlertRule(id: string, projectId = 'proj_001'): Observable<void> {
    return this.http.delete<void>(`${BASE}/v1/alerts/rules/${id}`, { params: { projectId } })
  }

  // ── Saved searches ──────────────────────────────────────────────────────────
  getSavedSearches(projectId = 'proj_001'): Observable<{ searches: SavedSearch[] }> {
    return this.http.get<{ searches: SavedSearch[] }>(`${BASE}/v1/search/saved`, { params: { projectId } })
  }

  saveSearch(projectId: string, name: string, query: any): Observable<{ search: SavedSearch }> {
    return this.http.post<{ search: SavedSearch }>(`${BASE}/v1/search/saved`, { projectId, name, query })
  }

  deleteSavedSearch(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/v1/search/saved/${id}`)
  }
}
