import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, KeyRound, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { apiRequest } from '../../lib/apiClient';
import { useOrg } from '../../app/OrgContext';
import { canManageOperations } from '../../lib/permissions';
import { formatDateTime } from '../../lib/format';
import { DataTable } from '../../components/data/DataControls';
import { EmptyState, PermissionDeniedState, Skeleton } from '../../components/feedback/States';
import { FormField, Modal } from '../../components/forms/FormField';
import { useToast } from '../../components/feedback/ToastContext';
import type { IngestionKeyItem, ServiceItem } from '../../types/api';

export function IntegrationsPage() {
  const { role } = useOrg();
  const canOperate = canManageOperations(role);
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [showCreate, setShowCreate] = React.useState(false);
  const [name, setName] = React.useState('');
  const [serviceId, setServiceId] = React.useState('');
  const [revealedKey, setRevealedKey] = React.useState<string | null>(null);

  const keysQuery = useQuery({
    queryKey: ['ingestion-keys'],
    queryFn: () => apiRequest<IngestionKeyItem[]>('/ingestion-keys'),
    enabled: canOperate,
  });

  const servicesQuery = useQuery({
    queryKey: ['services'],
    queryFn: () => apiRequest<ServiceItem[]>('/services'),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ plaintextKey: string; keyPrefix: string }>('/ingestion-keys', {
        method: 'POST',
        body: { name, serviceId },
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['ingestion-keys'] });
      setRevealedKey(res.data.plaintextKey);
      setShowCreate(false);
      setName('');
      pushToast({ title: 'Ingestion key generated', description: 'Copy it now — shown once.', variant: 'success' });
    },
  });

  const rotateMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest<{ plaintextKey: string }>(`/ingestion-keys/${id}/rotate`, { method: 'POST' }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['ingestion-keys'] });
      setRevealedKey(res.data.plaintextKey);
      pushToast({ title: 'Key rotated', description: 'Previous key revoked immediately.', variant: 'info' });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/ingestion-keys/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['ingestion-keys'] });
      pushToast({ title: 'Key revoked', variant: 'success' });
    },
  });

  if (!canOperate) {
    return (
      <PermissionDeniedState message="Managing per-service telemetry ingestion keys requires SRE or Admin permissions." />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Integrations &amp; Ingestion Keys</h1>
          <p className="text-xs text-ink-secondary">
            Per-service scoped API keys hashed with SHA-256 for trusted metric ingestion (`POST /api/v1/ingest/metrics`).
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setServiceId(servicesQuery.data?.data[0]?.id ?? '');
            setShowCreate(true);
          }}
          className="btn-primary text-xs"
        >
          <Plus className="h-4 w-4" /> Create Key
        </button>
      </div>

      {revealedKey && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-2">
          <p className="text-xs font-semibold text-emerald-200">
            Copy this ingestion key now — plaintext is never stored or displayed again:
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 overflow-x-auto rounded bg-canvas px-3 py-2 font-mono text-xs text-emerald-300">
              {revealedKey}
            </code>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(revealedKey);
                pushToast({ title: 'Copied to clipboard', variant: 'success' });
              }}
              className="btn-secondary text-xs shrink-0"
            >
              <Copy className="h-3.5 w-3.5" /> Copy
            </button>
            <button type="button" onClick={() => setRevealedKey(null)} className="btn-ghost text-xs">
              Dismiss
            </button>
          </div>
        </div>
      )}

      {keysQuery.isLoading ? (
        <Skeleton className="h-48" />
      ) : (keysQuery.data?.data ?? []).length === 0 ? (
        <EmptyState
          title="No ingestion keys yet"
          description="Create a scoped key to push cpu_percent, memory_percent, request_rate, or custom service metrics."
          icon={<KeyRound className="h-5 w-5" />}
        />
      ) : (
        <div className="panel overflow-hidden">
          <DataTable
            rows={keysQuery.data!.data}
            rowKey={(k) => k.id}
            columns={[
              { key: 'name', header: 'Name', render: (k) => <span className="font-medium text-ink">{k.name}</span> },
              { key: 'prefix', header: 'Prefix', render: (k) => <code className="font-mono text-xs text-accent">{k.keyPrefix}…</code> },
              { key: 'service', header: 'Service', render: (k) => <span className="text-xs text-ink-secondary">{k.service?.name ?? '—'}</span> },
              {
                key: 'status',
                header: 'Status',
                render: (k) => (
                  <span className={`rounded border px-2 py-0.5 text-2xs font-mono uppercase ${k.status === 'active' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-border bg-canvas text-ink-muted'}`}>
                    {k.status}
                  </span>
                ),
              },
              {
                key: 'used',
                header: 'Last Used',
                render: (k) => <span className="mono-num text-xs text-ink-muted">{formatDateTime(k.lastUsedAt)}</span>,
              },
              {
                key: 'actions',
                header: 'Actions',
                className: 'text-right',
                render: (k) =>
                  k.status === 'active' ? (
                    <div className="inline-flex gap-1.5">
                      <button type="button" onClick={() => rotateMutation.mutate(k.id)} className="btn-secondary py-1 text-xs">
                        <RefreshCw className="h-3 w-3" /> Rotate
                      </button>
                      <button type="button" onClick={() => revokeMutation.mutate(k.id)} className="btn-danger py-1 text-xs">
                        <Trash2 className="h-3 w-3" /> Revoke
                      </button>
                    </div>
                  ) : null,
              },
            ]}
          />
        </div>
      )}

      <div className="panel p-4 space-y-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
          Example Ingestion Payload
        </h2>
        <pre className="overflow-x-auto rounded bg-canvas p-3 font-mono text-xs text-ink-secondary">
{`curl -X POST http://localhost:4000/api/v1/ingest/metrics \\
  -H "Content-Type: application/json" \\
  -H "X-Ingestion-Key: sops_live_your_key_here" \\
  -d '{
    "samples": [
      { "metricName": "cpu_percent", "value": 42.5, "unit": "percent", "timestamp": "${new Date().toISOString()}" },
      { "metricName": "request_rate", "value": 128.4, "unit": "rps", "timestamp": "${new Date().toISOString()}" }
    ]
  }'`}
        </pre>
      </div>

      <Modal open={showCreate} title="Create Scoped Ingestion Key" onClose={() => setShowCreate(false)} size="md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <FormField label="Key Label" required>
            <input className="input" placeholder="Prod collector agent" value={name} onChange={(e) => setName(e.target.value)} required />
          </FormField>
          <FormField label="Scoped Service" required>
            <select className="select w-full" value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
              {(servicesQuery.data?.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.environment})</option>
              ))}
            </select>
          </FormField>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setShowCreate(false)}>Cancel</button>
            <button type="submit" disabled={createMutation.isPending || !serviceId} className="btn-primary">Generate Key</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
