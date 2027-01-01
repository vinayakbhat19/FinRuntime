import { createContext, useContext, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMatch } from 'react-router-dom'
import type { MeResponse, RoleKey, WorkspaceSummary } from '@/api/types'
import { apiClient, IS_DEV_FIXTURES_ENABLED } from '@/api/client'
import { ApiClientError, devFixtureStore } from '@/api/devFixtures'

export const DEFAULT_WORKSPACE_ID = 'ws-kestrel-inr-01'

interface AuthContextValue {
  me: MeResponse | null
  isLoading: boolean
  isAuthenticated: boolean
  error: Error | null
  workspaceId: string
  workspaces: WorkspaceSummary[]
  switchDemoPersona: (role: RoleKey) => void
  loginDemo: () => void
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ workspaceId: fallbackWorkspace, children }: {
  workspaceId?: string
  children: ReactNode
}) {
  const queryClient = useQueryClient()
  const match = useMatch('/app/:ws/*')
  const routeWorkspace = match?.params.ws
  const session = useQuery({
    queryKey: ['auth-session'], queryFn: apiClient.getSession, retry: false,
    enabled: !IS_DEV_FIXTURES_ENABLED,
  })
  const directory = useQuery({
    queryKey: ['workspace-directory', session.data?.user_id], queryFn: apiClient.getWorkspaces,
    enabled: !IS_DEV_FIXTURES_ENABLED && Boolean(session.data) && !session.isError, retry: false,
  })
  const workspaceId = IS_DEV_FIXTURES_ENABLED
    ? fallbackWorkspace ?? DEFAULT_WORKSPACE_ID
    : routeWorkspace ?? directory.data?.[0]?.id ?? ''
  const membership = useQuery({
    queryKey: ['me', workspaceId],
    queryFn: () => apiClient.getMe(workspaceId),
    retry: false,
    enabled: IS_DEV_FIXTURES_ENABLED || Boolean(workspaceId && session.data && !session.isError),
  })

  const switchDemoPersona = (role: RoleKey) => {
    if (!IS_DEV_FIXTURES_ENABLED) return
    devFixtureStore.switchPersona(role)
    void queryClient.invalidateQueries()
  }

  const loginDemo = () => {
    if (!IS_DEV_FIXTURES_ENABLED) return
    devFixtureStore.login()
    void queryClient.invalidateQueries()
  }

  const logout = async () => {
    if (IS_DEV_FIXTURES_ENABLED) {
      devFixtureStore.logout()
      await queryClient.invalidateQueries()
    } else {
      await apiClient.logout()
      queryClient.clear()
    }
  }

  const error = session.error ?? membership.error ?? directory.error
  const authenticationError = error instanceof ApiClientError && error.status === 401
  const authenticated = IS_DEV_FIXTURES_ENABLED
    ? Boolean(membership.data && !membership.isError)
    : Boolean(session.data && !session.isError && !authenticationError)
  const loading = IS_DEV_FIXTURES_ENABLED
    ? membership.isLoading
    : session.isLoading || directory.isLoading || membership.isLoading

  return (
    <AuthContext.Provider value={{
      me: authenticated && !membership.isError ? (membership.data ?? null) : null,
      isLoading: loading,
      isAuthenticated: authenticated,
      error: authenticationError ? null : error,
      workspaceId,
      workspaces: directory.data ?? [],
      switchDemoPersona,
      loginDemo,
      logout,
    }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
