import { Link, Navigate, useNavigate } from 'react-router-dom'
import { ShieldCheck } from 'lucide-react'
import { IS_DEV_FIXTURES_ENABLED } from '@/api/client'
import { DEMO_PERSONAS } from '@/api/devFixtures'
import { DEFAULT_WORKSPACE_ID, useAuth } from '@/auth/AuthContext'
import { Card, StatusBadge } from '@/design-system/primitives'

export function LoginPage() {
  const navigate = useNavigate()
  const { isAuthenticated, switchDemoPersona } = useAuth()

  if (!IS_DEV_FIXTURES_ENABLED && isAuthenticated) return <Navigate to="/onboarding" replace />

  return (
    <div
      className="min-h-screen px-6 py-10"
      style={{
        background: 'linear-gradient(180deg, #F5F7FA 0%, #E3ECF1 65%, #F7F8FA 100%)',
      }}
    >
      {/* 12-column Header */}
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

      {/* 12-column Centered Card */}
      <main className="mx-auto grid max-w-6xl grid-cols-12 gap-5">
        <div className="col-span-12 md:col-span-8 md:col-start-3 lg:col-span-6 lg:col-start-4">
          <Card className="space-y-6 p-7">
            <div>
              <h1 className="type-h2 text-[#111315]">
                Log in to{' '}
                <span className="font-serif-editorial font-normal italic">FinRuntime</span>
              </h1>
              <p className="type-caption mt-1 text-slate-500">
                Sign in through your identity provider to continue to your workspace.
              </p>
            </div>

            {!IS_DEV_FIXTURES_ENABLED && (
              <a
                href="/api/v1/auth/login"
                className="btn-spring type-caption inline-flex w-full justify-center rounded-full bg-[#111315] px-6 py-3 font-medium text-white hover:bg-slate-800"
              >
                Continue to log in
              </a>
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
                Sign up with email
              </Link>
            </div>
          </Card>
        </div>
      </main>
    </div>
  )
}
