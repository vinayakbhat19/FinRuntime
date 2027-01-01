import { useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { ShieldCheck } from 'lucide-react'
import { IS_DEV_FIXTURES_ENABLED } from '@/api/client'
import { DEMO_PERSONAS } from '@/api/devFixtures'
import { DEFAULT_WORKSPACE_ID, useAuth } from '@/auth/AuthContext'
import { Button, Card, InlineAlert, StatusBadge } from '@/design-system/primitives'

export function LoginPage() {
  const navigate = useNavigate()
  const { isAuthenticated, switchDemoPersona, loginDemo } = useAuth()
  const [email, setEmail] = useState('')
  const [otpSent, setOtpSent] = useState(false)
  const [otpCode, setOtpCode] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  if (!IS_DEV_FIXTURES_ENABLED && isAuthenticated) return <Navigate to="/onboarding" replace />

  const handleSendOtp = (e: React.FormEvent) => {
    e.preventDefault()
    if (!email.trim()) {
      setErrorMsg('Enter your email address.')
      return
    }
    setErrorMsg(null)
    if (IS_DEV_FIXTURES_ENABLED) {
      setOtpSent(true)
    } else {
      window.location.href = `/api/v1/auth/login?login_hint=${encodeURIComponent(email.trim())}`
    }
  }

  const handleVerifyOtp = (e: React.FormEvent) => {
    e.preventDefault()
    if (otpCode.trim().length !== 6) {
      setErrorMsg('Enter the 6-digit OTP sent to your email.')
      return
    }
    setErrorMsg(null)
    const matched = DEMO_PERSONAS.find(
      (p) => p.user.email?.toLowerCase() === email.trim().toLowerCase(),
    )
    if (matched) {
      switchDemoPersona(matched.role_key)
    } else {
      loginDemo()
    }
    navigate(`/app/${DEFAULT_WORKSPACE_ID}/overview`)
  }

  return (
    <div
      className="min-h-screen px-6 py-10"
      style={{
        background: 'linear-gradient(180deg, #F5F7FA 0%, #E3ECF1 65%, #F7F8FA 100%)',
      }}
    >
      <header className="mx-auto grid max-w-6xl grid-cols-12 items-center gap-5 pb-10">
        <div className="col-span-6">
          <Link to="/" className="inline-flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-full border border-[#111315]/20 bg-white text-[#111315]">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </div>
            <span className="type-body font-semibold text-[#111315]">FinRuntime</span>
          </Link>
        </div>
        <div className="col-span-6 flex justify-end">
          <Link
            to="/signup"
            className="btn-spring type-caption rounded-full border border-slate-200 bg-white px-4 py-2 font-medium text-[#111315] hover:bg-slate-50"
          >
            Sign up
          </Link>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl grid-cols-12 gap-5">
        <div className="col-span-12 md:col-span-8 md:col-start-3 lg:col-span-6 lg:col-start-4">
          <Card className="space-y-6 p-7">
            <div>
              <h1 className="type-h2 text-[#111315]">
                Log in to{' '}
                <span className="font-serif-editorial font-normal italic">FinRuntime</span>
              </h1>
              <p className="type-caption mt-1 text-slate-500">
                Sign in with a one-time verification code sent to your email.
              </p>
            </div>

            {errorMsg && (
              <InlineAlert tone="danger" title="Sign-in error">
                {errorMsg}
              </InlineAlert>
            )}

            {!otpSent ? (
              <form className="space-y-4" onSubmit={handleSendOtp}>
                <label className="block space-y-1">
                  <span className="type-caption font-medium text-slate-700">Email</span>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="aarav@kestrelpay.in"
                    className="type-body w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-[#111315]"
                  />
                </label>

                <Button type="submit" variant="primary" className="w-full rounded-full">
                  Send Email OTP
                </Button>
              </form>
            ) : (
              <form className="space-y-4" onSubmit={handleVerifyOtp}>
                <InlineAlert tone="info" title="Dev OTP Sent">
                  Enter any 6-digit code (e.g. <span className="font-mono font-semibold">123456</span>) for{' '}
                  {email}. In production, Clerk sends the live email OTP.
                </InlineAlert>

                <label className="block space-y-1">
                  <span className="type-caption font-medium text-slate-700">6-digit OTP</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="123456"
                    className="type-body w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 font-mono tracking-widest text-[#111315]"
                  />
                </label>

                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    className="rounded-full"
                    onClick={() => setOtpSent(false)}
                  >
                    Back
                  </Button>
                  <Button type="submit" variant="primary" className="flex-1 rounded-full">
                    Verify & Log in
                  </Button>
                </div>
              </form>
            )}

            {IS_DEV_FIXTURES_ENABLED && (
              <div className="space-y-2 border-t border-slate-100 pt-4">
                <div className="type-caption font-medium text-slate-500">
                  Quick demo personas
                </div>
                <div className="grid gap-2">
                  {DEMO_PERSONAS.map((persona) => (
                    <button
                      key={persona.role_key}
                      type="button"
                      onClick={() => {
                        switchDemoPersona(persona.role_key)
                        navigate(`/app/${DEFAULT_WORKSPACE_ID}/overview`)
                      }}
                      className="btn-spring flex w-full cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-left hover:border-[#111315] hover:bg-slate-50"
                    >
                      <div>
                        <div className="type-caption font-semibold text-[#111315]">
                          {persona.user.display_name}
                        </div>
                        <div className="type-caption text-slate-500">{persona.user.email}</div>
                      </div>
                      <StatusBadge tone={persona.can_approve_sensitive ? 'teal' : 'neutral'}>
                        {persona.role_key}
                      </StatusBadge>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="type-caption border-t border-slate-100 pt-4 text-center text-slate-500">
              New to FinRuntime?{' '}
              <Link to="/signup" className="font-semibold text-[#111315] hover:underline">
                Sign up with email OTP
              </Link>
            </div>
          </Card>
        </div>
      </main>
    </div>
  )
}
