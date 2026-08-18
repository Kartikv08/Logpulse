import { Component, signal } from '@angular/core'
import { CommonModule } from '@angular/common'
import { FormsModule } from '@angular/forms'
import { Router, RouterLink } from '@angular/router'
import { AuthService } from '../../core/auth.service'

@Component({
  selector: 'lp-register',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './register.component.html',
  styleUrls: ['./auth-page.scss'],
})
export class RegisterComponent {
  orgName = ''
  name = ''
  email = ''
  password = ''
  loading = signal(false)
  error = signal<string | null>(null)

  constructor(private auth: AuthService, private router: Router) {}

  submit(): void {
    if (!this.orgName || !this.name || !this.email || !this.password) return
    this.loading.set(true)
    this.error.set(null)

    this.auth.register({ orgName: this.orgName, name: this.name, email: this.email, password: this.password }).subscribe({
      next: (r) => this.router.navigate(['/verify-email'], { queryParams: { email: this.email, devCode: r.devCode ?? null } }),
      error: (err) => {
        this.loading.set(false)
        this.error.set(err?.status === 409 ? 'That email is already registered' : 'Unable to create your account — try again')
      },
    })
  }
}
