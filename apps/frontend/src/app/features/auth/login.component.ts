import { Component, signal } from '@angular/core'
import { CommonModule } from '@angular/common'
import { FormsModule } from '@angular/forms'
import { Router, RouterLink } from '@angular/router'
import { AuthService } from '../../core/auth.service'

@Component({
  selector: 'lp-login',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './login.component.html',
  styleUrls: ['./auth-page.scss'],
})
export class LoginComponent {
  email = ''
  password = ''
  loading = signal(false)
  error = signal<string | null>(null)

  constructor(private auth: AuthService, private router: Router) {}

  submit(): void {
    if (!this.email || !this.password) return
    this.loading.set(true)
    this.error.set(null)

    this.auth.login(this.email, this.password).subscribe({
      next: () => this.router.navigateByUrl('/dashboard'),
      error: (err) => {
        this.loading.set(false)
        if (err?.status === 403 && err?.error?.requiresVerification) {
          this.router.navigate(['/verify-email'], { queryParams: { email: this.email, reason: 'unverified' } })
          return
        }
        this.error.set(err?.status === 401 ? 'Invalid email or password' : 'Unable to sign in — try again')
      },
    })
  }
}
