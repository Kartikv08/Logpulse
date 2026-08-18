import { ApplicationConfig, APP_INITIALIZER, inject } from '@angular/core'
import { provideRouter, Router } from '@angular/router'
import { provideHttpClient, withInterceptors, type HttpInterceptorFn } from '@angular/common/http'
import { provideAnimations } from '@angular/platform-browser/animations'
import { Routes } from '@angular/router'
import { catchError, firstValueFrom, of, throwError } from 'rxjs'
import { AuthService } from './core/auth.service'
import { authGuard, guestGuard } from './core/auth.guard'

// JWT interceptor — attaches Bearer token to every API request, and redirects
// to /login when the backend rejects the token as invalid/expired.
const jwtInterceptor: HttpInterceptorFn = (req, next) => {
  const router = inject(Router)
  const token = localStorage.getItem('lp_token')
  const authed = token && req.url.includes('/v1/') ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req

  return next(authed).pipe(
    catchError(err => {
      if (err?.status === 401 && !req.url.includes('/v1/auth/login') && !req.url.includes('/v1/auth/register')) {
        localStorage.removeItem('lp_token')
        router.navigateByUrl('/login')
      }
      return throwError(() => err)
    }),
  )
}

export const routes: Routes = [
  { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
  {
    path: 'login',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/auth/login.component').then(m => m.LoginComponent),
  },
  {
    path: 'register',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/auth/register.component').then(m => m.RegisterComponent),
  },
  {
    path: 'verify-email',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/auth/verify-email.component').then(m => m.VerifyEmailComponent),
  },
  {
    path: 'dashboard',
    canActivate: [authGuard],
    loadComponent: () => import('./features/dashboard/dashboard.component').then(m => m.DashboardComponent),
  },
  {
    path: 'logs',
    canActivate: [authGuard],
    loadComponent: () => import('./features/log-explorer/log-explorer.component').then(m => m.LogExplorerComponent),
  },
  {
    path: 'alerts',
    canActivate: [authGuard],
    loadComponent: () => import('./features/alerts/alerts.component').then(m => m.AlertsComponent),
  },
  {
    path: 'settings',
    canActivate: [authGuard],
    loadComponent: () => import('./features/settings/settings.component').then(m => m.SettingsComponent),
  },
  { path: '**', redirectTo: 'dashboard' },
]

// Validates any stored token against the backend before the router runs its
// first navigation, so guards see an accurate authenticated state.
function initAuth() {
  const auth = inject(AuthService)
  return () => firstValueFrom(auth.restoreSession().pipe(catchError(() => of(false))))
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(routes),
    provideHttpClient(withInterceptors([jwtInterceptor])),
    provideAnimations(),
    { provide: APP_INITIALIZER, useFactory: initAuth, multi: true },
  ],
}
