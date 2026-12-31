import React from 'react';
import type { DependencyGraphResponse } from '../../types/api';

function statusStroke(status: string): string {
  switch (status) {
    case 'healthy':
      return '#22c55e';
    case 'degraded':
      return '#f59e0b';
    case 'down':
      return '#ef4444';
    case 'paused':
      return '#94a3b8';
    default:
      return '#64748b';
  }
}

export function ServiceTopologyGraph({
  graph,
  selectedId,
  impactIds,
  onSelect,
}: {
  graph: DependencyGraphResponse;
  selectedId: string | null;
  impactIds: Set<string>;
  onSelect: (serviceId: string) => void;
}) {
  const layout = React.useMemo(() => {
    const count = Math.max(graph.nodes.length, 1);
    const width = 820;
    const height = 420;
    const cx = width / 2;
    const cy = height / 2;
    const rx = Math.min(310, Math.max(160, count * 42));
    const ry = Math.min(145, Math.max(100, count * 22));

    const positions = new Map<string, { x: number; y: number }>();
    graph.nodes.forEach((node, idx) => {
      if (count === 1) {
        positions.set(node.id, { x: cx, y: cy });
        return;
      }
      const angle = (2 * Math.PI * idx) / count - Math.PI / 2;
      positions.set(node.id, {
        x: cx + rx * Math.cos(angle),
        y: cy + ry * Math.sin(angle),
      });
    });
    return { width, height, positions };
  }, [graph.nodes]);

  const nodeW = 152;
  const nodeH = 54;

  return (
    <div className="panel overflow-x-auto bg-canvas/70 p-2">
      <svg
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        className="w-full min-w-[680px] h-[420px]"
        role="img"
        aria-label="Service dependency topology graph"
      >
        <defs>
          <marker
            id="arrow-default"
            viewBox="0 0 10 10"
            refX="10"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#475569" />
          </marker>
          <marker
            id="arrow-active"
            viewBox="0 0 10 10"
            refX="10"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8" />
          </marker>
        </defs>

        {/* Edges */}
        {graph.edges.map((edge) => {
          const from = layout.positions.get(edge.sourceServiceId);
          const to = layout.positions.get(edge.targetServiceId);
          if (!from || !to) return null;

          const dx = to.x - from.x;
          const dy = to.y - from.y;
          const dist = Math.hypot(dx, dy) || 1;
          const sx = from.x + (dx / dist) * 58;
          const sy = from.y + (dy / dist) * 28;
          const ex = to.x - (dx / dist) * 62;
          const ey = to.y - (dy / dist) * 30;
          const highlighted =
            selectedId &&
            (edge.sourceServiceId === selectedId ||
              edge.targetServiceId === selectedId ||
              (impactIds.has(edge.sourceServiceId) && impactIds.has(edge.targetServiceId)));

          const mx = (sx + ex) / 2;
          const my = (sy + ey) / 2 - 6;

          return (
            <g key={edge.id}>
              <line
                x1={sx}
                y1={sy}
                x2={ex}
                y2={ey}
                stroke={highlighted ? '#38bdf8' : '#334155'}
                strokeWidth={highlighted ? 2.2 : 1.4}
                strokeDasharray={edge.relationshipType === 'async_event' ? '5 4' : undefined}
                markerEnd={highlighted ? 'url(#arrow-active)' : 'url(#arrow-default)'}
              />
              <text
                x={mx}
                y={my}
                textAnchor="middle"
                className="fill-slate-400 font-mono text-[9px]"
              >
                {edge.relationshipType.replace('_', ' ')}
              </text>
            </g>
          );
        })}

        {/* Nodes */}
        {graph.nodes.map((node) => {
          const pos = layout.positions.get(node.id);
          if (!pos) return null;
          const isSelected = selectedId === node.id;
          const isImpacted = impactIds.has(node.id);
          const stroke = isSelected ? '#38bdf8' : statusStroke(node.currentStatus);

          return (
            <g
              key={node.id}
              transform={`translate(${pos.x - nodeW / 2}, ${pos.y - nodeH / 2})`}
              className="cursor-pointer focus:outline-none"
              role="button"
              tabIndex={0}
              aria-label={`${node.name} (${node.currentStatus})`}
              onClick={() => onSelect(node.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(node.id);
                }
              }}
            >
              <rect
                width={nodeW}
                height={nodeH}
                rx={8}
                fill={isSelected ? '#102437' : isImpacted ? '#18212e' : '#0f141c'}
                stroke={stroke}
                strokeWidth={isSelected ? 2.4 : 1.6}
              />
              <circle cx={14} cy={19} r={4.5} fill={statusStroke(node.currentStatus)} />
              <text
                x={25}
                y={22}
                className="fill-slate-100 font-sans text-[11px] font-semibold"
              >
                {node.name.length > 17 ? `${node.name.slice(0, 16)}…` : node.name}
              </text>
              <text x={14} y={40} className="fill-slate-400 font-mono text-[9.5px]">
                {node.currentStatus.toUpperCase()}
                {node.lastLatencyMs !== null ? ` · ${node.lastLatencyMs}ms` : ''}
                {node.isSimulated ? ' · SIM' : ''}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
