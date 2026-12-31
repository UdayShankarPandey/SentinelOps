import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Download, Link2, Plus, Send, Trash2 } from 'lucide-react';
import { apiDownload, apiRequest } from '../../lib/apiClient';
import { useAuth } from '../../app/AuthContext';
import { useOrg } from '../../app/OrgContext';
import { canManageOperations, canOperateIncident } from '../../lib/permissions';
import { formatDateTime } from '../../lib/format';
import {
  AlertStatusBadge,
  SeverityBadge,
  SourceBadge,
} from '../../components/status/Badges';
import { IncidentActionPanel } from '../../components/incidents/IncidentActionPanel';
import { IncidentTimeline } from '../../components/incidents/IncidentTimeline';
import { ErrorState, Skeleton } from '../../components/feedback/States';
import { FormField } from '../../components/forms/FormField';
import { useToast } from '../../components/feedback/ToastContext';
import type {
  IncidentDetailResponse,
  OrgMember,
  PostmortemActionItem,
  PostmortemStatus,
} from '../../types/api';

export function IncidentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { role, activeOrgId } = useOrg();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [tab, setTab] = React.useState<'timeline' | 'postmortem'>('timeline');
  const [comment, setComment] = React.useState('');

  const incidentQuery = useQuery({
    queryKey: ['incident', id],
    queryFn: () => apiRequest<IncidentDetailResponse>(`/incidents/${id}`),
    enabled: Boolean(id),
  });

  const membersQuery = useQuery({
    queryKey: ['members', activeOrgId],
    queryFn: () => apiRequest<OrgMember[]>(`/organizations/${activeOrgId}/members`),
    enabled: Boolean(activeOrgId),
  });

  const inc = incidentQuery.data?.data;
  const canAssign = canManageOperations(role);
  const canOperate = canOperateIncident(role, user?.id, inc?.assigneeId);

  // Postmortem local draft state synced when incident loads
  const [pmStatus, setPmStatus] = React.useState<PostmortemStatus>('not_started');
  const [pmDraft, setPmDraft] = React.useState({
    summary: '',
    customerImpact: '',
    detection: '',
    contributingFactors: '',
    rootCause: '',
    whatWentWell: '',
    whatCouldImprove: '',
    actionItems: [] as PostmortemActionItem[],
  });

  React.useEffect(() => {
    if (!inc) return;
    setPmStatus(inc.postmortemStatus);
    setPmDraft({
      summary: inc.postmortem.summary,
      customerImpact: inc.postmortem.customerImpact,
      detection: inc.postmortem.detection,
      contributingFactors: inc.postmortem.contributingFactors,
      rootCause: inc.postmortem.rootCause || inc.rootCauseNotes,
      whatWentWell: inc.postmortem.whatWentWell,
      whatCouldImprove: inc.postmortem.whatCouldImprove,
      actionItems: inc.postmortem.actionItems,
    });
  }, [inc]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['incident', id] });
    void queryClient.invalidateQueries({ queryKey: ['incidents'] });
    void queryClient.invalidateQueries({ queryKey: ['overview'] });
    void queryClient.invalidateQueries({ queryKey: ['reliability'] });
  };

  const transitionMutation = useMutation({
    mutationFn: ({ target, reason }: { target: string; reason?: string }) =>
      apiRequest(`/incidents/${id}/status`, {
        method: 'PATCH',
        body: {
          status: target,
          reason: target === 'resolved' ? undefined : reason,
          resolutionSummary: target === 'resolved' ? reason : undefined,
        },
      }),
    onSuccess: () => {
      invalidate();
      pushToast({ title: 'Incident status updated', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Transition rejected',
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    },
  });

  const assignMutation = useMutation({
    mutationFn: (assigneeId: string | null) =>
      apiRequest(`/incidents/${id}/assign`, { method: 'POST', body: { assigneeId } }),
    onSuccess: () => {
      invalidate();
      pushToast({ title: 'Assignee updated', variant: 'success' });
    },
  });

  const commentMutation = useMutation({
    mutationFn: (message: string) =>
      apiRequest(`/incidents/${id}/events`, { method: 'POST', body: { message } }),
    onSuccess: () => {
      setComment('');
      invalidate();
      pushToast({ title: 'Note added to timeline', variant: 'success' });
    },
  });

  const savePmMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/incidents/${id}/postmortem`, {
        method: 'PUT',
        body: { postmortemStatus: pmStatus, postmortem: pmDraft },
      }),
    onSuccess: () => {
      invalidate();
      pushToast({ title: 'Postmortem saved', variant: 'success' });
    },
  });

  const handleExport = async (format: 'markdown' | 'json') => {
    try {
      const { blob, filename } = await apiDownload(`/incidents/${id}/export`, { format });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      pushToast({ title: `Exported ${filename}`, variant: 'success' });
    } catch {
      pushToast({ title: 'Export failed', variant: 'error' });
    }
  };

  if (incidentQuery.isLoading) return <Skeleton className="h-96" />;
  if (incidentQuery.isError || !inc) {
    return (
      <ErrorState
        message={incidentQuery.error instanceof Error ? incidentQuery.error.message : 'Incident not found'}
        onRetry={() => void incidentQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <Link to="/incidents" className="inline-flex items-center gap-1 text-xs text-ink-secondary hover:text-accent">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to incidents
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-semibold text-accent">{inc.incidentKey}</span>
            <SeverityBadge severity={inc.severity} />
            <SourceBadge source={inc.source} />
          </div>
          <h1 className="text-xl font-semibold text-ink">{inc.title}</h1>
          {inc.description && <p className="max-w-3xl text-xs text-ink-secondary">{inc.description}</p>}
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void handleExport('markdown')} className="btn-secondary text-xs">
            <Download className="h-3.5 w-3.5" /> Export MD
          </button>
          <button type="button" onClick={() => void handleExport('json')} className="btn-secondary text-xs">
            <Download className="h-3.5 w-3.5" /> Export JSON
          </button>
        </div>
      </div>

      {/* State Machine Actions */}
      <IncidentActionPanel
        incident={inc}
        role={role}
        canOperate={canOperate}
        isPending={transitionMutation.isPending}
        onTransition={(target, reason) => transitionMutation.mutate({ target, reason })}
      />

      {/* Metadata Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="panel p-4 space-y-2.5 text-xs">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">Ownership &amp; Timing</h2>
          <div className="flex items-center justify-between gap-2">
            <span className="text-ink-secondary">Assignee</span>
            <select
              aria-label="Incident assignee"
              disabled={!canAssign || assignMutation.isPending}
              className="select text-xs py-1"
              value={inc.assigneeId ?? ''}
              onChange={(e) => assignMutation.mutate(e.target.value || null)}
            >
              <option value="">Unassigned</option>
              {(membersQuery.data?.data ?? []).map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.displayName} ({m.role})
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-between">
            <span className="text-ink-secondary">Owning Team</span>
            <span className="font-mono text-ink">{inc.owningTeam}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-ink-secondary">Opened</span>
            <span className="mono-num text-ink">{formatDateTime(inc.openedAt)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-ink-secondary">Acknowledged</span>
            <span className="mono-num text-ink">{formatDateTime(inc.acknowledgedAt)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-ink-secondary">Resolved</span>
            <span className="mono-num text-ink">{formatDateTime(inc.resolvedAt)}</span>
          </div>
        </div>

        <div className="panel p-4 lg:col-span-2 space-y-2.5">
          <div className="flex items-center gap-2">
            <Link2 className="h-4 w-4 text-accent" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Correlation Rationale &amp; Linked Signals ({inc.linkedAlerts.length})
            </h2>
          </div>
          <p className="text-xs text-ink">{inc.correlationRationale.summary}</p>
          <div className="flex flex-wrap gap-1.5">
            {inc.correlationRationale.rules.map((r) => (
              <span key={r} className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-2xs text-sky-300">
                {r}
              </span>
            ))}
          </div>
          {inc.linkedAlerts.length > 0 && (
            <ul className="space-y-1.5 pt-2 border-t border-border-subtle">
              {inc.linkedAlerts.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border-subtle bg-canvas/50 px-3 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <SeverityBadge severity={a.severity} />
                    <AlertStatusBadge status={a.status} />
                    <span className="font-medium text-ink">{a.title}</span>
                  </div>
                  <span className="mono-num text-2xs text-ink-muted">×{a.occurrenceCount}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Tabs: Derived Timeline / Postmortem */}
      <div className="flex gap-2 border-b border-border">
        <button
          type="button"
          onClick={() => setTab('timeline')}
          className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
            tab === 'timeline'
              ? 'border-accent text-accent'
              : 'border-transparent text-ink-secondary hover:text-ink'
          }`}
        >
          Immutable Timeline ({inc.timeline.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('postmortem')}
          className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
            tab === 'postmortem'
              ? 'border-accent text-accent'
              : 'border-transparent text-ink-secondary hover:text-ink'
          }`}
        >
          Blameless Postmortem ({inc.postmortemStatus.replace('_', ' ')})
        </button>
      </div>

      {tab === 'timeline' ? (
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (comment.trim()) commentMutation.mutate(comment.trim());
            }}
            className="panel p-4 flex flex-col sm:flex-row gap-2.5"
          >
            <input
              type="text"
              className="input flex-1"
              disabled={!canOperate}
              placeholder={
                canOperate
                  ? 'Add investigation note or mitigation update...'
                  : 'Read-only — cannot post notes to this incident'
              }
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
            <button
              type="submit"
              disabled={!canOperate || !comment.trim() || commentMutation.isPending}
              className="btn-primary shrink-0"
            >
              <Send className="h-3.5 w-3.5" /> Post note
            </button>
          </form>

          <div className="panel p-5">
            <IncidentTimeline events={inc.timeline} />
          </div>
        </div>
      ) : (
        <form
          className="panel p-5 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            savePmMutation.mutate();
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-ink-secondary">
              Structure: Summary → Impact → Detection → Contributing Factors → Root Cause → What Went Well → Improvements → Actions.
            </p>
            <select
              aria-label="Postmortem status"
              disabled={!canOperate}
              className="select"
              value={pmStatus}
              onChange={(e) => setPmStatus(e.target.value as PostmortemStatus)}
            >
              <option value="not_started">Not started</option>
              <option value="draft">Draft</option>
              <option value="in_review">In review</option>
              <option value="published">Published</option>
            </select>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <FormField label="Summary">
              <textarea rows={3} disabled={!canOperate} className="input" value={pmDraft.summary} onChange={(e) => setPmDraft({ ...pmDraft, summary: e.target.value })} />
            </FormField>
            <FormField label="Customer / User Impact">
              <textarea rows={3} disabled={!canOperate} className="input" value={pmDraft.customerImpact} onChange={(e) => setPmDraft({ ...pmDraft, customerImpact: e.target.value })} />
            </FormField>
            <FormField label="Detection">
              <textarea rows={2} disabled={!canOperate} className="input" value={pmDraft.detection} onChange={(e) => setPmDraft({ ...pmDraft, detection: e.target.value })} />
            </FormField>
            <FormField label="Contributing Factors">
              <textarea rows={2} disabled={!canOperate} className="input" value={pmDraft.contributingFactors} onChange={(e) => setPmDraft({ ...pmDraft, contributingFactors: e.target.value })} />
            </FormField>
            <FormField label="Root Cause (if known)">
              <textarea rows={3} disabled={!canOperate} className="input" value={pmDraft.rootCause} onChange={(e) => setPmDraft({ ...pmDraft, rootCause: e.target.value })} />
            </FormField>
            <FormField label="What Went Well">
              <textarea rows={3} disabled={!canOperate} className="input" value={pmDraft.whatWentWell} onChange={(e) => setPmDraft({ ...pmDraft, whatWentWell: e.target.value })} />
            </FormField>
          </div>
          <FormField label="What Could Improve">
            <textarea rows={2} disabled={!canOperate} className="input" value={pmDraft.whatCouldImprove} onChange={(e) => setPmDraft({ ...pmDraft, whatCouldImprove: e.target.value })} />
          </FormField>

          <div className="space-y-2 border-t border-border pt-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Corrective Action Items
              </h3>
              {canOperate && (
                <button
                  type="button"
                  onClick={() =>
                    setPmDraft({
                      ...pmDraft,
                      actionItems: [
                        ...pmDraft.actionItems,
                        { id: `act_${Date.now()}`, title: '', ownerId: null, dueDate: null, status: 'open' },
                      ],
                    })
                  }
                  className="btn-secondary py-1 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" /> Add item
                </button>
              )}
            </div>
            {pmDraft.actionItems.map((item, idx) => (
              <div key={item.id} className="flex flex-wrap items-center gap-2">
                <input
                  disabled={!canOperate}
                  className="input flex-1 min-w-[200px]"
                  placeholder="Corrective action description"
                  value={item.title}
                  onChange={(e) => {
                    const next = [...pmDraft.actionItems];
                    next[idx] = { ...item, title: e.target.value };
                    setPmDraft({ ...pmDraft, actionItems: next });
                  }}
                />
                <select
                  disabled={!canOperate}
                  className="select text-xs"
                  value={item.status}
                  onChange={(e) => {
                    const next = [...pmDraft.actionItems];
                    next[idx] = { ...item, status: e.target.value as PostmortemActionItem['status'] };
                    setPmDraft({ ...pmDraft, actionItems: next });
                  }}
                >
                  <option value="open">Open</option>
                  <option value="in_progress">In progress</option>
                  <option value="done">Done</option>
                </select>
                {canOperate && (
                  <button
                    type="button"
                    aria-label="Remove action item"
                    onClick={() =>
                      setPmDraft({
                        ...pmDraft,
                        actionItems: pmDraft.actionItems.filter((_, i) => i !== idx),
                      })
                    }
                    className="btn-ghost p-1.5 text-ink-muted hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="flex justify-end">
            <button type="submit" disabled={!canOperate || savePmMutation.isPending} className="btn-primary">
              {savePmMutation.isPending ? 'Saving...' : 'Save Postmortem'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
