import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FlaskConical, Plus, Trash2 } from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/apiClient';
import { useOrg } from '../../app/OrgContext';
import { canManageOperations } from '../../lib/permissions';
import { DETECTION_METHOD_LABELS, OPERATOR_LABELS } from '../../lib/constants';
import { DataTable } from '../../components/data/DataControls';
import { SeverityBadge } from '../../components/status/Badges';
import { EmptyState, ErrorState, Skeleton } from '../../components/feedback/States';
import { FormField, Modal } from '../../components/forms/FormField';
import { useToast } from '../../components/feedback/ToastContext';
import type {
  AlertRuleItem,
  ComparisonOperator,
  DetectionMethod,
  MetricName,
  ServiceItem,
  Severity,
} from '../../types/api';

interface PreviewResult {
  previewOnly: boolean;
  sampleOrigin: string;
  samplesEvaluated: number;
  outcome: {
    status: string;
    observedValue: number | null;
    summary: string;
    breachCount: number;
    sampleCount: number;
  };
}

export function AlertRulesPage() {
  const { role } = useOrg();
  const canOperate = canManageOperations(role);
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [showCreate, setShowCreate] = React.useState(false);
  const [previewRule, setPreviewRule] = React.useState<AlertRuleItem | null>(null);
  const [previewServiceId, setPreviewServiceId] = React.useState('');
  const [previewResult, setPreviewResult] = React.useState<PreviewResult | null>(null);

  const [form, setForm] = React.useState({
    name: '',
    description: '',
    detectionMethod: 'static_threshold' as DetectionMethod,
    metric: 'http_latency_ms' as MetricName,
    operator: 'gt' as ComparisonOperator,
    threshold: 1000,
    windowSeconds: 300,
    minSampleCount: 3,
    windowSampleCount: 5,
    samplesToTrigger: 3,
    severity: 'high' as Severity,
    cooldownSeconds: 180,
    zScoreThreshold: 3,
    secondMetric: 'error_rate' as MetricName,
    secondThreshold: 0.1,
  });
  const [formError, setFormError] = React.useState<string | null>(null);

  const rulesQuery = useQuery({
    queryKey: ['alert-rules'],
    queryFn: () => apiRequest<AlertRuleItem[]>('/alert-rules'),
  });

  const servicesQuery = useQuery({
    queryKey: ['services'],
    queryFn: () => apiRequest<ServiceItem[]>('/services'),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest('/alert-rules', {
        method: 'POST',
        body: {
          name: form.name,
          description: form.description,
          detectionMethod: form.detectionMethod,
          metric: form.metric,
          operator: form.operator,
          threshold: form.threshold,
          windowSeconds: form.windowSeconds,
          minSampleCount: form.minSampleCount,
          windowSampleCount: form.windowSampleCount,
          samplesToTrigger: form.samplesToTrigger,
          severity: form.severity,
          cooldownSeconds: form.cooldownSeconds,
          baselineConfig: {
            zScoreThreshold: form.zScoreThreshold,
            dispersionType: 'mad',
            direction: 'above',
            baselineSamples: 12,
          },
          multiSignalConditions:
            form.detectionMethod === 'multi_signal'
              ? [
                  { metric: form.metric, operator: form.operator, threshold: form.threshold, minSampleCount: 1 },
                  { metric: form.secondMetric, operator: 'gt', threshold: form.secondThreshold, minSampleCount: 1 },
                ]
              : [],
        },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['alert-rules'] });
      setShowCreate(false);
      setFormError(null);
      pushToast({ title: 'Alert rule created', variant: 'success' });
    },
    onError: (err) => setFormError(err instanceof ApiError ? err.message : 'Unable to save rule'),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      apiRequest(`/alert-rules/${id}`, { method: 'PATCH', body: { enabled } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['alert-rules'] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/alert-rules/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['alert-rules'] });
      pushToast({ title: 'Rule deleted', variant: 'success' });
    },
  });

  const previewMutation = useMutation({
    mutationFn: ({ ruleId, serviceId }: { ruleId: string; serviceId: string }) =>
      apiRequest<PreviewResult>(`/alert-rules/${ruleId}/preview`, {
        method: 'POST',
        body: { serviceId },
      }),
    onSuccess: (res) => setPreviewResult(res.data),
    onError: (err) =>
      pushToast({ title: 'Preview failed', description: err instanceof Error ? err.message : 'Error', variant: 'error' }),
  });

  if (rulesQuery.isLoading) return <Skeleton className="h-64" />;
  if (rulesQuery.isError) {
    return (
      <ErrorState
        message={rulesQuery.error instanceof Error ? rulesQuery.error.message : 'Unable to load alert rules'}
        onRetry={() => void rulesQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Alert Rules</h1>
          <p className="text-xs text-ink-secondary">
            Explainable static threshold, rolling baseline (MAD/stddev), and multi-signal correlation rules.
          </p>
        </div>
        <button
          type="button"
          disabled={!canOperate}
          title={!canOperate ? 'Requires SRE or Admin role' : undefined}
          onClick={() => setShowCreate(true)}
          className="btn-primary text-xs"
        >
          <Plus className="h-4 w-4" /> New Rule
        </button>
      </div>

      {rulesQuery.data!.data.length === 0 ? (
        <EmptyState
          title="No alert rules configured"
          description="Create a threshold, baseline, or multi-signal rule to detect service issues automatically."
        />
      ) : (
        <div className="panel overflow-hidden">
          <DataTable
            rows={rulesQuery.data!.data}
            rowKey={(r) => r.id}
            columns={[
              {
                key: 'name',
                header: 'Rule',
                render: (r) => (
                  <div>
                    <p className="font-medium text-ink">{r.name}</p>
                    <p className="text-xs text-ink-muted line-clamp-1">{r.description}</p>
                  </div>
                ),
              },
              {
                key: 'method',
                header: 'Method',
                render: (r) => (
                  <span className="rounded border border-border bg-canvas px-2 py-0.5 font-mono text-2xs text-ink-secondary">
                    {DETECTION_METHOD_LABELS[r.detectionMethod] ?? r.detectionMethod}
                  </span>
                ),
              },
              {
                key: 'condition',
                header: 'Condition',
                render: (r) => (
                  <code className="font-mono text-xs text-ink">
                    {r.detectionMethod === 'rolling_baseline'
                      ? `${r.metric} > ${r.baselineConfig.zScoreThreshold}σ (${r.baselineConfig.dispersionType})`
                      : `${r.metric} ${OPERATOR_LABELS[r.operator] ?? r.operator} ${r.threshold} (${r.samplesToTrigger}/${r.windowSampleCount})`}
                  </code>
                ),
              },
              {
                key: 'severity',
                header: 'Severity',
                render: (r) => <SeverityBadge severity={r.severity} />,
              },
              {
                key: 'enabled',
                header: 'State',
                render: (r) => (
                  <button
                    type="button"
                    disabled={!canOperate}
                    onClick={() => toggleMutation.mutate({ id: r.id, enabled: !r.enabled })}
                    className={`rounded border px-2 py-0.5 font-mono text-2xs uppercase ${
                      r.enabled
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                        : 'border-border bg-canvas text-ink-muted'
                    }`}
                  >
                    {r.enabled ? 'Enabled' : 'Disabled'}
                  </button>
                ),
              },
              {
                key: 'actions',
                header: 'Actions',
                className: 'text-right',
                render: (r) => (
                  <div className="inline-flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewRule(r);
                        setPreviewResult(null);
                        setPreviewServiceId(servicesQuery.data?.data[0]?.id ?? '');
                      }}
                      className="btn-secondary py-1 text-xs"
                    >
                      <FlaskConical className="h-3 w-3" /> Preview
                    </button>
                    {canOperate && (
                      <button
                        type="button"
                        aria-label={`Delete ${r.name}`}
                        onClick={() => deleteMutation.mutate(r.id)}
                        className="btn-ghost p-1.5 text-ink-muted hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}

      {/* Create Modal */}
      <Modal open={showCreate} title="Create Alert Rule" onClose={() => setShowCreate(false)}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          {formError && (
            <div role="alert" className="rounded border border-red-500/40 bg-red-500/10 p-2.5 text-xs text-red-200">
              {formError}
            </div>
          )}
          <FormField label="Rule Name" required>
            <input className="input" placeholder="High Latency > 1000ms" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Detection Method">
              <select className="select w-full" value={form.detectionMethod} onChange={(e) => setForm({ ...form, detectionMethod: e.target.value as DetectionMethod })}>
                <option value="static_threshold">Static Threshold</option>
                <option value="rolling_baseline">Rolling Baseline (MAD)</option>
                <option value="multi_signal">Multi-Signal Correlation</option>
              </select>
            </FormField>
            <FormField label="Severity">
              <select className="select w-full" value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value as Severity })}>
                <option value="critical">critical</option>
                <option value="high">high</option>
                <option value="medium">medium</option>
                <option value="low">low</option>
              </select>
            </FormField>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <FormField label="Metric">
              <select className="select w-full" value={form.metric} onChange={(e) => setForm({ ...form, metric: e.target.value as MetricName })}>
                <option value="http_latency_ms">http_latency_ms</option>
                <option value="availability_check">availability_check</option>
                <option value="error_rate">error_rate</option>
                <option value="cpu_percent">cpu_percent</option>
                <option value="memory_percent">memory_percent</option>
                <option value="request_rate">request_rate</option>
              </select>
            </FormField>
            <FormField label="Operator">
              <select className="select w-full" value={form.operator} onChange={(e) => setForm({ ...form, operator: e.target.value as ComparisonOperator })}>
                <option value="gt">&gt;</option>
                <option value="gte">&gt;=</option>
                <option value="lt">&lt;</option>
                <option value="lte">&lt;=</option>
                <option value="eq">==</option>
                <option value="neq">!=</option>
              </select>
            </FormField>
            <FormField label={form.detectionMethod === 'rolling_baseline' ? 'z-Score Threshold' : 'Threshold'}>
              <input
                type="number"
                step="any"
                className="input mono-num"
                value={form.detectionMethod === 'rolling_baseline' ? form.zScoreThreshold : form.threshold}
                onChange={(e) =>
                  form.detectionMethod === 'rolling_baseline'
                    ? setForm({ ...form, zScoreThreshold: Number(e.target.value) })
                    : setForm({ ...form, threshold: Number(e.target.value) })
                }
              />
            </FormField>
          </div>

          {form.detectionMethod === 'multi_signal' && (
            <div className="grid grid-cols-2 gap-3 rounded border border-border bg-canvas p-3">
              <FormField label="Second Signal Metric">
                <select className="select w-full" value={form.secondMetric} onChange={(e) => setForm({ ...form, secondMetric: e.target.value as MetricName })}>
                  <option value="error_rate">error_rate</option>
                  <option value="availability_check">availability_check</option>
                  <option value="cpu_percent">cpu_percent</option>
                </select>
              </FormField>
              <FormField label="Second Threshold (>)">
                <input type="number" step="any" className="input mono-num" value={form.secondThreshold} onChange={(e) => setForm({ ...form, secondThreshold: Number(e.target.value) })} />
              </FormField>
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <FormField label="Trigger Samples">
              <input type="number" min={1} className="input mono-num" value={form.samplesToTrigger} onChange={(e) => setForm({ ...form, samplesToTrigger: Number(e.target.value) })} />
            </FormField>
            <FormField label="Window Samples">
              <input type="number" min={1} className="input mono-num" value={form.windowSampleCount} onChange={(e) => setForm({ ...form, windowSampleCount: Number(e.target.value) })} />
            </FormField>
            <FormField label="Cooldown (s)">
              <input type="number" min={0} className="input mono-num" value={form.cooldownSeconds} onChange={(e) => setForm({ ...form, cooldownSeconds: Number(e.target.value) })} />
            </FormField>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setShowCreate(false)}>Cancel</button>
            <button type="submit" disabled={createMutation.isPending} className="btn-primary">Create Rule</button>
          </div>
        </form>
      </Modal>

      {/* Rule Preview Modal */}
      <Modal
        open={previewRule !== null}
        title={`Test / Preview: ${previewRule?.name ?? ''}`}
        description="Evaluates rule logic against recent persisted samples without creating alerts or incidents."
        onClose={() => setPreviewRule(null)}
        size="md"
      >
        <div className="space-y-4">
          <FormField label="Target Service (Historical Samples)">
            <select className="select w-full" value={previewServiceId} onChange={(e) => setPreviewServiceId(e.target.value)}>
              {(servicesQuery.data?.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </FormField>
          <button
            type="button"
            disabled={!previewRule || !previewServiceId || previewMutation.isPending}
            onClick={() => previewRule && previewMutation.mutate({ ruleId: previewRule.id, serviceId: previewServiceId })}
            className="btn-primary w-full"
          >
            {previewMutation.isPending ? 'Evaluating...' : 'Run Rule Preview'}
          </button>
          {previewResult && (
            <div className="rounded-md border border-border-strong bg-canvas p-3 space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-mono uppercase font-semibold text-accent">
                  Result: {previewResult.outcome.status}
                </span>
                <span className="mono-num text-ink-muted">
                  {previewResult.samplesEvaluated} sample(s) scanned
                </span>
              </div>
              <p className="text-ink-secondary">{previewResult.outcome.summary}</p>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
