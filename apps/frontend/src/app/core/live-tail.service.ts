import { Injectable, OnDestroy } from '@angular/core'
import { Subject, Observable } from 'rxjs'
import { share } from 'rxjs/operators'
import type { LogEntry, AlertEvent } from '@logpulse/shared-types'
import { environment } from '../../environments/environment'

export type LiveMessage =
  | { type: 'connected'; projectId: string; ts: string }
  | { type: 'log';       data: LogEntry }
  | { type: 'alert';     data: AlertEvent }
  | { type: 'error';     message: string }
  | { type: 'ack';       filters: Record<string, string> }

@Injectable({ providedIn: 'root' })
export class LiveTailService implements OnDestroy {
  private ws: WebSocket | null = null
  private subject = new Subject<LiveMessage>()
  private projectId = ''

  readonly messages$: Observable<LiveMessage> = this.subject.asObservable().pipe(share())

  connect(projectId: string, filters?: { level?: string; service?: string }): void {
    if (this.ws && this.projectId === projectId) return   // already connected
    this.disconnect()

    this.projectId = projectId
    const wsBase   = environment.apiUrl.replace(/^http/, 'ws')
    this.ws        = new WebSocket(`${wsBase}/v1/live/${projectId}/tail`)

    this.ws.onopen = () => {
      if (filters) this.setFilters(filters)
    }

    this.ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data) as LiveMessage
        this.subject.next(msg)
      } catch {}
    }

    this.ws.onclose = (evt) => {
      if (!evt.wasClean) {
        // Reconnect after 3s on unexpected close
        setTimeout(() => this.connect(projectId, filters), 3000)
      }
    }

    this.ws.onerror = () => {
      this.subject.next({ type: 'error', message: 'WebSocket error' })
    }
  }

  setFilters(filters: { level?: string; service?: string }): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(filters))
    }
  }

  disconnect(): void {
    if (this.ws) {
      this.ws.close(1000, 'client disconnect')
      this.ws = null
    }
  }

  get isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN
  }

  ngOnDestroy(): void {
    this.disconnect()
    this.subject.complete()
  }
}
