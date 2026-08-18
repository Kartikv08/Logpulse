import { Component, OnInit, signal } from '@angular/core'
import { CommonModule } from '@angular/common'
import { FormsModule } from '@angular/forms'
import type { Project } from '@logpulse/shared-types'
import { ApiService } from '../../core/api.service'
import { ProjectService } from '../../core/project.service'
import { environment } from '../../../environments/environment'

interface ApiKeyRow {
  id: string
  name: string
  key_preview: string
  created_at: string
  last_used: string | null
}

@Component({
  selector: 'lp-settings',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './settings.component.html',
  styleUrls: ['./settings.component.scss'],
})
export class SettingsComponent implements OnInit {
  section = 'general'
  saved = false
  showKey = false

  loading = signal(true)
  project = signal<Project | null>(null)
  apiKeys = signal<ApiKeyRow[]>([])
  newKeyPlaintext = signal<string | null>(null)

  cfg = {
    projectName: '',
    environment: 'production',
    timezone: 'UTC',
    retentionDays: '30',
    compressAfterDays: '3',
    batchSize: 10000,
    slackWebhook: '',
    alertEmail: '',
    pagerdutyKey: '',
    notifyCritical: true,
    notifyHigh: true,
    kafkaBrokers: 'localhost:9092',
    kafkaPartitions: 12,
    kafkaCompression: 'lz4',
  }

  constructor(private api: ApiService, private projectSvc: ProjectService) {}

  ngOnInit(): void {
    // orgs can have multiple projects — operate on the current one for now
    const project = this.projectSvc.currentProject()
    this.project.set(project)
    if (project) {
      this.cfg.projectName = project.name
      this.cfg.environment = project.environment
      this.cfg.retentionDays = String(project.retentionDays)
      this.loadApiKeys(project.id)
    }
    this.loading.set(false)
  }

  loadApiKeys(projectId: string): void {
    this.api.getApiKeys(projectId).subscribe(({ keys }) => this.apiKeys.set(keys))
  }

  get ingestEndpoint(): string {
    return `${environment.ingestUrl}/v1/ingest/logs`
  }

  get nodeSnippet(): string {
    const key = this.project()?.apiKey ?? '<your project api key>'
    return `// No published SDK yet — POST directly to the ingest endpoint.
async function logEvent(level, message, extra = {}) {
  await fetch('${this.ingestEndpoint}', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': '${key}',
    },
    body: JSON.stringify({
      service: 'my-service',
      logs: [{ level, message, ...extra }],
    }),
  })
}

logEvent('info', 'Server started', { durationMs: 12 })
logEvent('error', 'DB query failed', { durationMs: 5012 })`
  }

  get curlSnippet(): string {
    const key = this.project()?.apiKey ?? '<your project api key>'
    return `curl -X POST ${this.ingestEndpoint} \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: ${key}" \\
  -d '{"service":"my-service","logs":[{"level":"info","message":"Hello from my app"}]}'`
  }

  createProject(): void {
    if (!this.cfg.projectName.trim()) return
    this.api.createProject({ name: this.cfg.projectName, environment: this.cfg.environment }).subscribe(({ project }) => {
      this.project.set(project)
      this.projectSvc.setCurrentProject(project)
      void this.projectSvc.load()
      this.loadApiKeys(project.id)
    })
  }

  save(): void {
    const project = this.project()
    if (!project) return
    this.api.updateProject(project.id, {
      name: this.cfg.projectName,
      retentionDays: Number(this.cfg.retentionDays),
    }).subscribe(() => {
      this.saved = true
      setTimeout(() => { this.saved = false }, 2500)
    })
  }

  copyKey(): void {
    const key = this.project()?.apiKey
    if (key) navigator.clipboard.writeText(key).catch(() => {})
  }

  generateKey(): void {
    const project = this.project()
    if (!project) return
    const name = prompt('Name for this API key (e.g. "Production SDK")')
    if (!name) return
    this.api.createApiKey(project.id, name).subscribe(({ key }) => {
      this.newKeyPlaintext.set(key)
      this.loadApiKeys(project.id)
    })
  }

  revokeKey(keyId: string): void {
    const project = this.project()
    if (!project) return
    if (!confirm('Revoke this API key? Anything using it will stop being able to send logs.')) return
    this.api.revokeApiKey(project.id, keyId).subscribe(() => this.loadApiKeys(project.id))
  }
}
