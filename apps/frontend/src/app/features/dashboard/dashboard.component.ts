import { Component, OnInit, OnDestroy } from '@angular/core'
import { CommonModule } from '@angular/common'
import { RouterLink } from '@angular/router'
import { AbsPipe } from '../../shared/abs.pipe'
import { interval, Subscription } from 'rxjs'
import { switchMap, startWith, filter } from 'rxjs/operators'
import { ApiService } from '../../core/api.service'
import { LiveTailService } from '../../core/live-tail.service'
import { AuthService } from '../../core/auth.service'
import { ProjectService } from '../../core/project.service'
import type { LogEntry, DashboardStats, AlertEvent } from '@logpulse/shared-types'

@Component({
  selector: 'lp-dashboard',
  standalone: true,
  imports: [CommonModule, RouterLink, AbsPipe],
  templateUrl: './dashboard.component.html',
  styleUrls: ['./dashboard.component.scss'],
})
export class DashboardComponent implements OnInit, OnDestroy {
  stats: DashboardStats | null = null
  liveLogs: LogEntry[] = []
  chartBuckets: Array<{ label: string; infoH: number; warnH: number; errorH: number }> = []
  filter = ''
  paused = false
  now = new Date()
  stripeTimeouts = 47

  private subs = new Subscription()

  constructor(
    private api: ApiService,
    private liveTail: LiveTailService,
    public auth: AuthService,
    public projectSvc: ProjectService,
  ) { }

  ngOnInit(): void {
    const projectId = this.projectSvc.currentProjectId()
    if (!projectId) return

    // Connect WebSocket live tail
    this.liveTail.connect(projectId)
    this.subs.add(
      this.liveTail.messages$.pipe(filter(m => m.type === 'log')).subscribe(m => {
        if (!this.paused) {
          const entry = (m as any).data as LogEntry
          this.liveLogs = [entry, ...this.liveLogs].slice(0, 20)
        }
      }),
    )

    // Poll stats every 5s
    this.subs.add(
      interval(5000).pipe(startWith(0), switchMap(() => this.api.getDashboardStats(projectId))).subscribe(r => {
        this.stats = r.stats
        this.now = new Date()
      }),
    )
    // Poll logs every 2s
    this.subs.add(
      interval(2000).pipe(startWith(0), switchMap(() => this.api.getLogs({ projectId, limit: 20 }))).subscribe(r => {
        if (!this.paused) this.liveLogs = r.entries
      }),
    )
    // Poll chart every 15s
    this.subs.add(
      interval(15000).pipe(startWith(0), switchMap(() => this.api.getLogStats(projectId))).subscribe(r => {
        this.buildChart(r.buckets)
      }),
    )

    // Tick stripe timeouts counter
    this.subs.add(interval(3000).subscribe(() => {
      this.stripeTimeouts += Math.floor(Math.random() * 3)
    }))
  }

  ngOnDestroy(): void { this.subs.unsubscribe(); this.liveTail.disconnect() }

  setFilter(f: string): void { this.filter = f }

  get filteredLogs(): LogEntry[] {
    if (!this.filter) return this.liveLogs
    return this.liveLogs.filter(l =>
      this.filter === 'error' ? (l.level === 'error' || l.level === 'fatal') : l.level === this.filter,
    )
  }

  private buildChart(buckets: any[]): void {
    const maxVal = Math.max(...buckets.map((b: any) => (b.info ?? 0) + (b.warn ?? 0) + (b.error ?? 0)), 1)
    this.chartBuckets = buckets.slice(-12).map((b: any) => {
      const total = (b.info ?? 0) + (b.warn ?? 0) + (b.error ?? 0)
      const scale = total / maxVal
      return {
        label: new Date(b.ts).toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', hour12: false }),
        infoH: Math.round(((b.info ?? 0) / Math.max(total, 1)) * 90 * scale),
        warnH: Math.round(((b.warn ?? 0) / Math.max(total, 1)) * 90 * scale),
        errorH: Math.round(((b.error ?? 0) / Math.max(total, 1)) * 90 * scale),
      }
    })
  }
}
