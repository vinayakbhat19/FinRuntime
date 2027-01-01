import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider } from '@/auth/AuthContext'
import { ThemeProvider } from '@/design-system/ThemeContext'
import { AppShell } from '@/components/AppShell'
import { LandingPage } from '@/features/landing/LandingPage'
import { LoginPage } from '@/features/auth/LoginPage'
import { SignupPage } from '@/features/auth/SignupPage'
import { OnboardingPage } from '@/features/auth/OnboardingPage'
import { OverviewPage } from '@/features/overview/OverviewPage'
import { WorkspacePage } from '@/features/workspace/WorkspacePage'
import { ForecastStudioPage } from '@/features/analysis/ForecastStudioPage'
import { ForecastDetailPage } from '@/features/analysis/ForecastDetailPage'
import { BudgetsPage } from '@/features/budgets/BudgetsPage'
import { ModulesPage } from '@/features/modules/ModulesPage'
import { ModuleBuilderPage } from '@/features/modules/ModuleBuilderPage'
import { ModuleRecordsPage } from '@/features/modules/ModuleRecordsPage'
import { RecordDetailPage } from '@/features/modules/RecordDetailPage'
import { PoliciesPage } from '@/features/policies/PoliciesPage'
import { ActivityPage } from '@/features/activity/ActivityPage'
import { ConnectionsPage } from '@/features/connections/ConnectionsPage'
import { SettingsPage } from '@/features/settings/SettingsPage'
import { AdminPage } from '@/features/admin/AdminPage'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: true,
    },
  },
})

export function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
        <AuthProvider>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/signup" element={<SignupPage />} />
            <Route path="/onboarding" element={<OnboardingPage />} />
            <Route path="/app/:ws" element={<AppShell />}>
              <Route index element={<WorkspacePage />} />
              <Route path="workspace" element={<WorkspacePage />} />
              <Route path="overview" element={<WorkspacePage />} />
              <Route path="dashboard" element={<OverviewPage />} />
              <Route path="analysis" element={<ForecastStudioPage />} />
              <Route path="forecasts/:id" element={<ForecastDetailPage />} />
              <Route path="budgets" element={<BudgetsPage />} />
              <Route path="modules" element={<ModulesPage />} />
              <Route path="builder/:module" element={<ModuleBuilderPage />} />
              <Route path="m/:key" element={<ModuleRecordsPage />} />
              <Route path="m/:key/:record" element={<RecordDetailPage />} />
              <Route path="policies" element={<PoliciesPage />} />
              <Route path="approvals" element={<WorkspacePage />} />
              <Route path="approvals/:id" element={<WorkspacePage />} />
              <Route path="activity" element={<ActivityPage />} />
              <Route path="connections" element={<ConnectionsPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="admin" element={<AdminPage />} />
            </Route>
            <Route
              path="*"
              element={<Navigate to="/onboarding" replace />}
            />
          </Routes>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
    </ThemeProvider>
  )
}

export default App
