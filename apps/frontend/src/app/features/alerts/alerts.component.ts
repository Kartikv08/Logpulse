import { Component, OnInit, OnDestroy } from '@angular/core'
import { CommonModule } from '@angular/common'
import { interval, Subscription } from 'rxjs'
import { switchMap, startWith } from 'rxjs/operators'
import { ApiService } from '../../core/api.service'
import { ProjectService } from '../../core/project.service'
import type { AlertEvent, AlertRule } from '@logpulse/shared-types'

@Component({
  selector: 'lp-alerts',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './alerts.component.html',
  styleUrls: ['./alerts.component.scss'],
})
export class AlertsComponent implements OnInit, OnDestroy {
  events: AlertEvent[] = []
  rules: AlertRule[] = []
  activeTab: 'events' | 'rules' = 'events'
  eventFilter = 'all'

  private subs = new Subscription()

  constructor(private api: ApiService, public projectSvc: ProjectService) {}

  ngOnInit(): void {
    const projectId = this.projectSvc.currentProjectId()
    if (!projectId) return

    this.subs.add(
      interval(10000).pipe(startWith(0), switchMap(() => this.api.getAlertEvents(projectId))).subscribe(r => {
        this.events = r.events
      }),
    )
    this.subs.add(
      this.api.getAlertRules(projectId).subscribe(r => { this.rules = r.rules })
    )
  }

  ngOnDestroy(): void { this.subs.unsubscribe() }

  get filteredEvents(): AlertEvent[] {
    if (this.eventFilter === 'all') return this.events
    return this.events.filter(e => e.status === this.eventFilter)
  }

  get openCritical(): number { return this.events.filter(e => e.severity === 'critical' && e.status === 'open').length }
  get openHigh(): number     { return this.events.filter(e => e.severity === 'high' && e.status === 'open').length }
  get acknowledged(): number { return this.events.filter(e => e.status === 'acknowledged').length }
  get resolved(): number     { return this.events.filter(e => e.status === 'resolved').length }

  acknowledge(evt: AlertEvent): void {
    const projectId = this.projectSvc.currentProjectId()
    if (!projectId) return
    this.api.acknowledgeAlert(evt.id, projectId).subscribe(r => {
      const idx = this.events.findIndex(e => e.id === evt.id)
      if (idx !== -1) this.events[idx] = r.event
    })
  }

  resolve(evt: AlertEvent): void {
    const projectId = this.projectSvc.currentProjectId()
    if (!projectId) return
    this.api.resolveAlert(evt.id, projectId).subscribe(r => {
      const idx = this.events.findIndex(e => e.id === evt.id)
      if (idx !== -1) this.events[idx] = r.event
    })
  }

  toggleRule(rule: AlertRule): void {
    const projectId = this.projectSvc.currentProjectId()
    if (!projectId) return
    this.api.toggleAlertRule(rule.id, projectId).subscribe(r => {
      const idx = this.rules.findIndex(rl => rl.id === rule.id)
      if (idx !== -1) this.rules[idx] = r.rule
    })
  }
}
