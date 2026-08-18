import { Component, OnInit, OnDestroy } from '@angular/core'
import { CommonModule } from '@angular/common'
import { FormsModule } from '@angular/forms'
import { interval, Subscription } from 'rxjs'
import { switchMap, startWith } from 'rxjs/operators'
import { ApiService } from '../../core/api.service'
import { LiveTailService } from '../../core/live-tail.service'
import { ProjectService } from '../../core/project.service'
import type { LogEntry } from '@logpulse/shared-types'

const SERVICES = ['payment-api', 'auth-service', 'order-service', 'api-gateway', 'cache-layer']

@Component({
  selector: 'lp-log-explorer',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './log-explorer.component.html',
  styleUrls: ['./log-explorer.component.scss'],
})
export class LogExplorerComponent implements OnInit, OnDestroy {
  allLogs: LogEntry[] = []
  searchQuery = ''
  timeRange = 60
  sortDesc = true
  liveMode = true
  expandedId: string | null = null
  pageSize = 50
  page = 1

  selectedLevels = new Set(['debug', 'info', 'warn', 'error', 'fatal'])
  selectedServices = new Set(SERVICES)
  services = SERVICES

  levels = [
    { key: 'error', label: 'ERROR', color: 'var(--red)' },
    { key: 'warn', label: 'WARN', color: 'var(--yellow)' },
    { key: 'info', label: 'INFO', color: 'var(--blue)' },
    { key: 'debug', label: 'DEBUG', color: 'var(--text3)' },
    { key: 'fatal', label: 'FATAL', color: '#FF8888' },
  ]

  private subs = new Subscription()

  constructor(private api: ApiService, private liveTail: LiveTailService, public projectSvc: ProjectService) { }

  ngOnInit(): void {
    const projectId = this.projectSvc.currentProjectId()
    if (!projectId) return

    this.subs.add(
      interval(2000).pipe(startWith(0), switchMap(() => this.api.getLogs({ projectId, limit: 500 }))).subscribe(r => {
        if (this.liveMode) this.allLogs = r.entries
      }),
    )
  }

  ngOnDestroy(): void { this.subs.unsubscribe(); this.liveTail.disconnect() }

  get filteredLogs(): LogEntry[] {
    let result = this.allLogs.filter(l => {
      if (!this.selectedLevels.has(l.level)) return false
      if (!this.selectedServices.has(l.service)) return false
      if (this.searchQuery) {
        const q = this.searchQuery.toLowerCase()
        if (!l.message.toLowerCase().includes(q) && !l.service.toLowerCase().includes(q)) return false
      }
      return true
    })
    return this.sortDesc
      ? result.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      : result.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
  }

  get displayedLogs(): LogEntry[] {
    return this.filteredLogs.slice(0, this.pageSize * this.page)
  }

  get remaining(): number {
    return this.filteredLogs.length - this.displayedLogs.length
  }

  loadMore(): void { this.page++ }
  toggleSort(): void { this.sortDesc = !this.sortDesc }
  toggleExpand(id: string): void { this.expandedId = this.expandedId === id ? null : id }
  onSearch(): void { this.page = 1 }

  setTimeRange(minutes: number): void {
    this.timeRange = minutes
    const projectId = this.projectSvc.currentProjectId()
    if (!projectId) return
    this.api.getLogs({ projectId, limit: 500 }).subscribe(r => { this.allLogs = r.entries })
  }

  toggleLevel(key: string): void {
    if (this.selectedLevels.has(key)) this.selectedLevels.delete(key)
    else this.selectedLevels.add(key)
    this.page = 1
  }

  toggleService(svc: string): void {
    if (this.selectedServices.has(svc)) this.selectedServices.delete(svc)
    else this.selectedServices.add(svc)
    this.page = 1
  }

  clearFilters(): void {
    this.selectedLevels = new Set(['debug', 'info', 'warn', 'error', 'fatal'])
    this.selectedServices = new Set(SERVICES)
    this.searchQuery = ''
    this.page = 1
  }

  countByLevel(level: string): number {
    return this.allLogs.filter(l => l.level === level).length
  }

  countByService(svc: string): number {
    return this.allLogs.filter(l => l.service === svc).length
  }

  metaEntries(meta: Record<string, unknown>): Array<{ k: string; v: unknown }> {
    return Object.entries(meta).map(([k, v]) => ({ k, v }))
  }

  typeof(v: unknown): string { return typeof v }

  trackById(_: number, log: LogEntry): string { return log.id }

  exportCsv(): void {
    const rows = [
      ['timestamp', 'level', 'service', 'message', 'traceId', 'durationMs'],
      ...this.filteredLogs.map(l => [l.timestamp, l.level, l.service, `"${l.message}"`, l.traceId ?? '', l.durationMs ?? '']),
    ]
    const csv = rows.map(r => r.join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `logpulse-export-${Date.now()}.csv`
    a.click()
  }
}