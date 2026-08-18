import { Injectable, signal, computed } from '@angular/core'
import { firstValueFrom } from 'rxjs'
import type { Project } from '@logpulse/shared-types'
import { ApiService } from './api.service'

@Injectable({ providedIn: 'root' })
export class ProjectService {
  private readonly _projects = signal<Project[]>([])
  private readonly _currentProject = signal<Project | null>(null)
  private readonly _loaded = signal(false)

  readonly projects = this._projects.asReadonly()
  readonly currentProject = this._currentProject.asReadonly()
  readonly currentProjectId = computed(() => this._currentProject()?.id)
  readonly loaded = this._loaded.asReadonly()

  constructor(private api: ApiService) {}

  /** Loads the org's projects and picks a current one — called after login/session restore. */
  async load(): Promise<void> {
    try {
      const { projects } = await firstValueFrom(this.api.getProjects())
      this._projects.set(projects)
      const stillValid = projects.find(p => p.id === this._currentProject()?.id)
      this._currentProject.set(stillValid ?? projects[0] ?? null)
    } catch {
      this._projects.set([])
      this._currentProject.set(null)
    } finally {
      this._loaded.set(true)
    }
  }

  setCurrentProject(project: Project): void {
    this._currentProject.set(project)
  }

  reset(): void {
    this._projects.set([])
    this._currentProject.set(null)
    this._loaded.set(false)
  }
}
