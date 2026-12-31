import React from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/apiClient';
import { useOrg } from '../../app/OrgContext';
import { canManageOperations } from '../../lib/permissions';
import { ServiceTopologyGraph } from '../../components/topology/ServiceTopologyGraph';
import { ServiceStatusBadge } from '../../components/status/Badges';
import { EmptyState, ErrorState, Skeleton } from '../../components/feedback/States';
import { FormField, Modal } from '../../components/forms/FormField';
import { useToast } from '../../components/feedback/ToastContext';
import type { DependencyGraphResponse, ServiceImpactResponse } from '../../types/api';

export function TopologyPage() {
  const { role } = useOrg();
  const canOperate = canManageOperations(role);
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [showAdd, setShowAdd] = React.useState(false);
  const [sourceServiceId, setSourceServiceId] = React.useState('');
  const [targetServiceId, setTargetServiceId] = React.useState('');
  const [relationshipType, setRelationshipType] = React.useState('depends_on');
  const [formError, setFormError] = React.useState<string | null>(null);

  const graphQuery = useQuery({
    queryKey: ['topology', 'graph'],
    queryFn: () => apiRequest<DependencyGraphResponse>('/dependencies/graph'),
  });

  const impactQuery = useQuery({
    queryKey: ['topology', 'impact', selectedId],
    queryFn: () => apiRequest<ServiceImpactResponse>(`/services/${selectedId}/impact`),
    enabled: Boolean(selectedId),
  });

  const addMutation = useMutation({
    mutationFn: () =>
      apiRequest('/dependencies', {
        method: 'POST',
        body: { sourceServiceId, targetServiceId, relationshipType },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['topology'] });
      setShowAdd(false);
      setFormError(null);
      pushToast({ title: 'Dependency edge added', variant: 'success' });
    },
    onError: (err) => {
      setFormError(err instanceof ApiError ? err.message : 'Unable to add dependency');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (edgeId: string) => apiRequest(`/dependencies/${edgeId}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['topology'] });
      pushToast({ title: 'Dependency removed', variant: 'success' });
    },
  });

  if (graphQuery.isLoading) return <Skeleton className="h-[460px]" />;
  if (graphQuery.isError) {
    return (
      <ErrorState
        message={graphQuery.error instanceof Error ? graphQuery.error.message : 'Failed to load topology'}
        onRetry={() => void graphQuery.refetch()}
      />
    );
  }

  const graph = graphQuery.data!.data;
  const impact = impactQuery.data?.data;
  const impactIds = new Set<string>([
    ...(selectedId ? [selectedId] : []),
    ...(impact?.upstream.map((u) => u.id) ?? []),
    ...(impact?.downstreamImpacted.map((d) => d.id) ?? []),
  ]);

  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Service Topology &amp; Impact</h1>
          <p className="text-xs text-ink-secondary">
            Click a node to inspect upstream dependencies and downstream blast radius used by alert correlation.
          </p>
        </div>
        <button
          type="button"
          disabled={!canOperate || graph.nodes.length < 2}
          onClick={() => {
            setSourceServiceId(graph.nodes[0]?.id ?? '');
            setTargetServiceId(graph.nodes[1]?.id ?? '');
            setShowAdd(true);
          }}
          className="btn-primary text-xs"
        >
          <Plus className="h-4 w-4" /> Add Dependency
        </button>
      </div>

      {graph.nodes.length === 0 ? (
        <EmptyState
          title="No services in topology"
          description="Register services to visualize dependency relationships and blast radius."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <div className="xl:col-span-2">
            <ServiceTopologyGraph
              graph={graph}
              selectedId={selectedId}
              impactIds={impactIds}
              onSelect={(id) => setSelectedId((prev) => (prev === id ? null : id))}
            />
          </div>

          <div className="panel p-4 space-y-4">
            <h2 className="text-sm font-semibold text-ink">Impact Inspector</h2>
            {!selectedId || !nodeMap.get(selectedId) ? (
              <p className="text-xs text-ink-muted">
                Select any service node in the diagram to trace upstream and downstream impact paths.
              </p>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <Link to={`/services/${selectedId}`} className="font-semibold text-accent hover:underline">
                    {nodeMap.get(selectedId)!.name}
                  </Link>
                  <ServiceStatusBadge status={nodeMap.get(selectedId)!.currentStatus} />
                </div>

                <div>
                  <p className="text-2xs font-semibold uppercase tracking-wider text-ink-muted mb-1">
                    Upstream Dependencies ({impact?.upstream.length ?? 0})
                  </p>
                  {impact && impact.upstream.length > 0 ? (
                    <ul className="space-y-1 text-xs">
                      {impact.upstream.map((u) => (
                        <li key={u.id} className="rounded border border-border-subtle px-2.5 py-1.5">
                          <span className="font-medium text-ink">{u.name}</span>
                          <p className="font-mono text-2xs text-ink-muted">{u.path.join(' → ')}</p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-ink-muted">None</p>
                  )}
                </div>

                <div>
                  <p className="text-2xs font-semibold uppercase tracking-wider text-ink-muted mb-1">
                    Downstream Impacted ({impact?.downstreamImpacted.length ?? 0})
                  </p>
                  {impact && impact.downstreamImpacted.length > 0 ? (
                    <ul className="space-y-1 text-xs">
                      {impact.downstreamImpacted.map((d) => (
                        <li key={d.id} className="rounded border border-amber-500/20 bg-amber-500/5 px-2.5 py-1.5">
                          <span className="font-medium text-ink">{d.name}</span>
                          <p className="font-mono text-2xs text-ink-muted">{d.path.join(' → ')}</p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-ink-muted">None</p>
                  )}
                </div>
              </div>
            )}

            <div className="border-t border-border pt-3 space-y-2">
              <p className="text-2xs font-semibold uppercase tracking-wider text-ink-muted">
                Mapped Edges ({graph.edges.length})
              </p>
              <ul className="max-h-44 overflow-y-auto space-y-1.5 text-xs">
                {graph.edges.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-2 rounded border border-border-subtle px-2.5 py-1.5">
                    <span className="truncate font-mono text-2xs text-ink-secondary">
                      {nodeMap.get(e.sourceServiceId)?.name ?? e.sourceServiceId} →{' '}
                      {nodeMap.get(e.targetServiceId)?.name ?? e.targetServiceId}{' '}
                      <span className="text-ink-muted">({e.relationshipType})</span>
                    </span>
                    {canOperate && (
                      <button
                        type="button"
                        onClick={() => deleteMutation.mutate(e.id)}
                        aria-label="Remove edge"
                        className="text-ink-muted hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      <Modal open={showAdd} title="Add Dependency Edge" onClose={() => setShowAdd(false)} size="md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            addMutation.mutate();
          }}
        >
          {formError && (
            <div role="alert" className="rounded border border-red-500/40 bg-red-500/10 p-2.5 text-xs text-red-200">
              {formError}
            </div>
          )}
          <FormField label="Source Service (caller)">
            <select className="select w-full" value={sourceServiceId} onChange={(e) => setSourceServiceId(e.target.value)}>
              {graph.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Target Service (dependency)">
            <select className="select w-full" value={targetServiceId} onChange={(e) => setTargetServiceId(e.target.value)}>
              {graph.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Relationship Type">
            <select className="select w-full" value={relationshipType} onChange={(e) => setRelationshipType(e.target.value)}>
              <option value="depends_on">depends_on</option>
              <option value="calls">calls</option>
              <option value="async_event">async_event</option>
              <option value="reads_from">reads_from</option>
              <option value="writes_to">writes_to</option>
            </select>
          </FormField>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setShowAdd(false)}>
              Cancel
            </button>
            <button type="submit" disabled={addMutation.isPending} className="btn-primary">
              Add Edge
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
