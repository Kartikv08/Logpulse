import { Component, OnInit, signal } from '@angular/core'
import { CommonModule } from '@angular/common'
import { FormsModule } from '@angular/forms'
import { ActivatedRoute, Router, RouterLink } from '@angular/router'
import { AuthService } from '../../core/auth.service'

@Component({
  selector: 'lp-verify-email',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './verify-email.component.html',
  styleUrls: ['./auth-page.scss'],
})
export class VerifyEmailComponent implements OnInit {
  email = ''
  code = ''
  loading = signal(false)
  error = signal<string | null>(null)
  info = signal<string | null>(null)
  devCode = signal<string | null>(null)

  constructor(private route: ActivatedRoute, private router: Router, private auth: AuthService) {}

  ngOnInit(): void {
    this.email = this.route.snapshot.queryParamMap.get('email') ?? ''
    const devCode = this.route.snapshot.queryParamMap.get('devCode')
    if (devCode) {
      this.devCode.set(devCode)
      this.code = devCode
    }
    if (this.route.snapshot.queryParamMap.get('reason') === 'unverified') {
      this.info.set('Your email needs to be verified before you can sign in.')
    }
  }

  submit(): void {
    if (!this.email || this.code.length !== 6) return
    this.loading.set(true)
    this.error.set(null)

    this.auth.verifyEmail(this.email, this.code).subscribe({
      next: () => this.router.navigateByUrl('/dashboard'),
      error: (err) => {
        this.loading.set(false)
        this.error.set(err?.status === 400 ? 'Invalid or expired code' : 'Unable to verify — try again')
      },
    })
  }

  resend(): void {
    if (!this.email) return
    this.error.set(null)
    this.info.set(null)
    this.auth.resendCode(this.email).subscribe({
      next: (r) => {
        this.info.set('A new code has been sent.')
        if (r.devCode) { this.devCode.set(r.devCode); this.code = r.devCode }
      },
      error: (err) => this.error.set(err?.status === 400 ? 'Email is already verified — try signing in' : 'Unable to resend code'),
    })
  }
}
