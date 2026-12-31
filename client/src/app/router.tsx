import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { useOrg } from './OrgContext';
import { AppShell } from '../components/layout/AppShell';
import { Skeleton } from '../components/feedback/States';

import { LoginPage } from '../features/auth/LoginPage';
import { RegisterPage } from '../features/auth/RegisterPage';
import { OnboardingPage } from '../features/auth/OnboardingPage';
import { CommandCenterPage } from '../features/overview/CommandCenterPage';
import { ServicesPage } from '../features/services/ServicesPage';
import { ServiceDetailPage } from '../features/services/ServiceDetailPage';
import { TopologyPage } from '../features/topology/TopologyPage';
import { MetricsPage } from '../features/metrics/MetricsPage';
import { AlertsPage } from '../features/alerts/AlertsPage';
import { IncidentsPage } from '../features/incidents/IncidentsPage';
import { IncidentDetailPage } from '../features/incidents/IncidentDetailPage';
import { OnCallPoliciesPage } from '../features/oncall/OnCallPoliciesPage';
import { ReliabilityPage } from '../features/analytics/ReliabilityPage';
import { SloPage } from '../features/analytics/SloPage';
import { PostmortemsPage } from '../features/analytics/PostmortemsPage';
import { TeamPage } from '../features/team/TeamPage';
import { IntegrationsPage } from '../features/integrations/IntegrationsPage';
import { AlertRulesPage } from '../features/alert-rules/AlertRulesPage';
import { AuditLogsPage } from '../features/audit/AuditLogsPage';
import { SettingsPage } from '../features/settings/SettingsPage';

function LoadingScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas p-8">
      <div className="w-full max-w-sm space-y-3">
        <Skeleton className="h-6 w-40 mx-auto" />
        <Skeleton className="h-4 w-64 mx-auto" />
      </div>
    </div>
  );
}

function ProtectedShell() {
  const { user, isLoading, organizations } = useAuth();
  const { activeOrg } = useOrg();

  if (isLoading) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  if (organizations.length === 0 || !activeOrg) return <Navigate to="/onboarding" replace />;

  return <AppShell />;
}

export function AppRouter() {
  const { user, isLoading } = useAuth();

  if (isLoading) return <LoadingScreen />;

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route path="/register" element={user ? <Navigate to="/" replace /> : <RegisterPage />} />
      <Route
        path="/onboarding"
        element={user ? <OnboardingPage /> : <Navigate to="/login" replace />}
      />

      <Route element={<ProtectedShell />}>
        <Route path="/" element={<CommandCenterPage />} />
        <Route path="/services" element={<ServicesPage />} />
        <Route path="/services/:id" element={<ServiceDetailPage />} />
        <Route path="/topology" element={<TopologyPage />} />
        <Route path="/metrics" element={<MetricsPage />} />
        <Route path="/alerts" element={<AlertsPage />} />
        <Route path="/incidents" element={<IncidentsPage />} />
        <Route path="/incidents/:id" element={<IncidentDetailPage />} />
        <Route path="/on-call" element={<OnCallPoliciesPage />} />
        <Route path="/analytics/reliability" element={<ReliabilityPage />} />
        <Route path="/analytics/slo" element={<SloPage />} />
        <Route path="/analytics/postmortems" element={<PostmortemsPage />} />
        <Route path="/manage/team" element={<TeamPage />} />
        <Route path="/manage/integrations" element={<IntegrationsPage />} />
        <Route path="/manage/alert-rules" element={<AlertRulesPage />} />
        <Route path="/manage/audit-logs" element={<AuditLogsPage />} />
        <Route path="/manage/settings" element={<SettingsPage />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
