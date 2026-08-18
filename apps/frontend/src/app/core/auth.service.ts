import { Injectable, signal, computed } from '@angular/core'
import { HttpClient } from '@angular/common/http'
import { Router } from '@angular/router'
import { Observable, from, of, switchMap, tap, map, catchError } from 'rxjs'
import type { User, Organisation } from '@logpulse/shared-types'
import { environment } from '../../environments/environment'
import { ProjectService } from './project.service'

const BASE = environment.apiUrl
const TOKEN_KEY = 'lp_token'

interface AuthResponse { token: string; user: User; org: Organisation | null }
interface RegisterResponse { user: User; requiresVerification: true; devCode?: string }
interface ResendResponse { requiresVerification: true; devCode?: string }

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly _user = signal<User | null>(null)
  private readonly _org = signal<Organisation | null>(null)
  private readonly _initialized = signal(false)

  readonly user = this._user.asReadonly()
  readonly org = this._org.asReadonly()
  readonly initialized = this._initialized.asReadonly()
  readonly isAuthenticated = computed(() => this._user() !== null)

  constructor(private http: HttpClient, private router: Router, private projects: ProjectService) {}

  /** Called once at app startup — validates any stored token and loads projects before resolving. */
  restoreSession(): Observable<boolean> {
    const token = localStorage.getItem(TOKEN_KEY)
    if (!token) {
      this._initialized.set(true)
      return of(false)
    }
    return this.http.get<{ user: User | null; org: Organisation | null }>(`${BASE}/v1/auth/me`).pipe(
      switchMap(({ user, org }) => {
        this._user.set(user)
        this._org.set(org)
        return user ? from(this.projects.load()).pipe(map(() => true)) : of(true)
      }),
      catchError(() => {
        localStorage.removeItem(TOKEN_KEY)
        this._user.set(null)
        this._org.set(null)
        return of(false)
      }),
      tap(() => this._initialized.set(true)),
    )
  }

  login(email: string, password: string): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${BASE}/v1/auth/login`, { email, password }).pipe(
      switchMap(res => {
        localStorage.setItem(TOKEN_KEY, res.token)
        this._user.set(res.user)
        this._org.set(res.org)
        return from(this.projects.load()).pipe(map(() => res))
      }),
    )
  }

  /** Creates the account and sends a verification code — does not log the user in yet. */
  register(data: { email: string; name: string; password: string; orgName: string }): Observable<RegisterResponse> {
    return this.http.post<RegisterResponse>(`${BASE}/v1/auth/register`, data)
  }

  verifyEmail(email: string, code: string): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${BASE}/v1/auth/verify-email`, { email, code }).pipe(
      switchMap(res => {
        localStorage.setItem(TOKEN_KEY, res.token)
        this._user.set(res.user)
        this._org.set(res.org)
        return from(this.projects.load()).pipe(map(() => res))
      }),
    )
  }

  resendCode(email: string): Observable<ResendResponse> {
    return this.http.post<ResendResponse>(`${BASE}/v1/auth/resend-code`, { email })
  }

  logout(): void {
    localStorage.removeItem(TOKEN_KEY)
    this._user.set(null)
    this._org.set(null)
    this.projects.reset()
    this.router.navigateByUrl('/login')
  }

  getToken(): string | null {
    return localStorage.getItem(TOKEN_KEY)
  }
}
