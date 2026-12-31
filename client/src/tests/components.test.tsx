import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { IncidentActionPanel } from '../components/incidents/IncidentActionPanel';
import { EmptyState, ErrorState } from '../components/feedback/States';
import { SourceBadge } from '../components/status/Badges';
import type { IncidentDetailResponse } from '../types/api';

const mockIncident = {
  id: 'inc_1',
  incidentKey: 'INC-1001',
  title: 'Test Incident',
  description: '',
  severity: 'high',
  status: 'open',
  owningTeam: 'platform',
  assigneeId: null,
  assignee: null,
  affectedServiceIds: [],
  affectedServices: [],
  alertIds: [],
  correlationRationale: { rules: ['manual'], summary: 'test', dependencyPaths: [], windowMinutes: 15 },
  allowedNextTransitions: ['acknowledged', 'resolved', 'suppressed'],
  openedAt: new Date().toISOString(),
  acknowledgedAt: null,
  investigationStartedAt: null,
  monitoringStartedAt: null,
  resolvedAt: null,
  suppressedAt: null,
  suppressionReason: null,
  reopenCount: 0,
  impactSummary: '',
  rootCauseNotes: '',
  mitigationNotes: '',
  resolutionSummary: '',
  postmortemStatus: 'not_started',
  postmortem: {
    summary: '',
    customerImpact: '',
    detection: '',
    contributingFactors: '',
    rootCause: '',
    whatWentWell: '',
    whatCouldImprove: '',
    publishedAt: null,
    actionItems: [],
  },
  source: 'simulated',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  linkedAlerts: [],
  timeline: [],
} satisfies IncidentDetailResponse;

describe('SentinelOps UI components', () => {
  it('disables incident action buttons for Viewer role', () => {
    render(
      <IncidentActionPanel
        incident={mockIncident}
        role="viewer"
        canOperate={false}
        isPending={false}
        onTransition={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Acknowledge' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Resolve Incident' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Suppress' })).toBeDisabled();
    expect(screen.getByText(/Read-only access/i)).toBeInTheDocument();
  });

  it('triggers onTransition when SRE clicks Acknowledge', async () => {
    const user = userEvent.setup();
    const onTransition = vi.fn();
    render(
      <IncidentActionPanel
        incident={mockIncident}
        role="sre"
        canOperate={true}
        isPending={false}
        onTransition={onTransition}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Acknowledge' }));
    expect(onTransition).toHaveBeenCalledWith('acknowledged');
  });

  it('renders error state with retry callback and empty state cleanly', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    render(<ErrorState message="Backend unreachable" onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Backend unreachable');
    await user.click(screen.getByRole('button', { name: /Retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    render(<EmptyState title="No alerts" description="Everything looks calm." />);
    expect(screen.getByText('No alerts')).toBeInTheDocument();
  });

  it('visibly distinguishes SIMULATED and LIVE source badges', () => {
    const { rerender } = render(<SourceBadge source="simulated" />);
    expect(screen.getByText('SIMULATED')).toBeInTheDocument();

    rerender(<SourceBadge source="live" />);
    expect(screen.getByText('LIVE')).toBeInTheDocument();
  });
});
