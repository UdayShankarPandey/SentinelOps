import mongoose from 'mongoose';
import { ServiceDependencyModel } from './dependency.model.js';
import { ServiceModel } from '../services/service.model.js';
import { conflict, notFound, validationError } from '../../shared/errors.js';
import { recordAuditLog } from '../audit/audit.service.js';
import type { RelationshipType } from '../../shared/constants.js';

export async function listDependencies(organizationId: string) {
  const docs = await ServiceDependencyModel.find({
    organizationId: new mongoose.Types.ObjectId(organizationId),
  }).lean();
  return docs.map((d) => ({
    id: d._id.toString(),
    sourceServiceId: d.sourceServiceId.toString(),
    targetServiceId: d.targetServiceId.toString(),
    relationshipType: d.relationshipType,
    description: d.description,
    createdAt: d.createdAt.toISOString(),
  }));
}

export async function createDependency(input: {
  organizationId: string;
  sourceServiceId: string;
  targetServiceId: string;
  relationshipType: RelationshipType;
  description?: string;
  actorId: string;
  actorRole: string;
  requestId: string;
}) {
  if (input.sourceServiceId === input.targetServiceId) {
    throw validationError('A service cannot depend on itself', [
      { field: 'targetServiceId', message: 'Choose a different target service' },
    ]);
  }
  const orgObjId = new mongoose.Types.ObjectId(input.organizationId);
  const [source, target] = await Promise.all([
    ServiceModel.findOne({ _id: input.sourceServiceId, organizationId: orgObjId }).select('_id name').lean(),
    ServiceModel.findOne({ _id: input.targetServiceId, organizationId: orgObjId }).select('_id name').lean(),
  ]);
  if (!source) throw notFound('Source service');
  if (!target) throw notFound('Target service');

  const existing = await ServiceDependencyModel.findOne({
    organizationId: orgObjId,
    sourceServiceId: source._id,
    targetServiceId: target._id,
  }).lean();
  if (existing) {
    throw conflict('Dependency edge already exists between these services');
  }

  const edge = await ServiceDependencyModel.create({
    organizationId: orgObjId,
    sourceServiceId: source._id,
    targetServiceId: target._id,
    relationshipType: input.relationshipType,
    description: input.description?.trim() ?? '',
  });

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: 'dependency.created',
    resourceType: 'serviceDependency',
    resourceId: edge._id.toString(),
    metadata: { source: source.name, target: target.name, relationshipType: edge.relationshipType },
    requestId: input.requestId,
  });

  return {
    id: edge._id.toString(),
    sourceServiceId: edge.sourceServiceId.toString(),
    targetServiceId: edge.targetServiceId.toString(),
    relationshipType: edge.relationshipType,
    description: edge.description,
    createdAt: edge.createdAt.toISOString(),
  };
}

export async function deleteDependency(input: {
  organizationId: string;
  dependencyId: string;
  actorId: string;
  actorRole: string;
  requestId: string;
}) {
  const deleted = await ServiceDependencyModel.findOneAndDelete({
    _id: new mongoose.Types.ObjectId(input.dependencyId),
    organizationId: new mongoose.Types.ObjectId(input.organizationId),
  });
  if (!deleted) throw notFound('Dependency edge');

  await recordAuditLog({
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: 'dependency.deleted',
    resourceType: 'serviceDependency',
    resourceId: input.dependencyId,
    metadata: {
      sourceServiceId: deleted.sourceServiceId.toString(),
      targetServiceId: deleted.targetServiceId.toString(),
    },
    requestId: input.requestId,
  });
}

export async function getDependencyGraph(organizationId: string) {
  const orgObjId = new mongoose.Types.ObjectId(organizationId);
  const [services, edges] = await Promise.all([
    ServiceModel.find({ organizationId: orgObjId }).sort({ name: 1 }).lean(),
    ServiceDependencyModel.find({ organizationId: orgObjId }).lean(),
  ]);

  return {
    nodes: services.map((s) => ({
      id: s._id.toString(),
      name: s.name,
      serviceKey: s.serviceKey,
      environment: s.environment,
      ownerTeam: s.ownerTeam,
      currentStatus: s.currentStatus,
      lastLatencyMs: s.lastLatencyMs,
      isSimulated: Boolean(s.isSimulated),
    })),
    edges: edges.map((e) => ({
      id: e._id.toString(),
      sourceServiceId: e.sourceServiceId.toString(),
      targetServiceId: e.targetServiceId.toString(),
      relationshipType: e.relationshipType,
      description: e.description,
    })),
  };
}

/**
 * Computes upstream dependencies (what this service calls/depends on) and
 * downstream impacted services (services that depend on this service).
 */
export async function getServiceImpact(organizationId: string, serviceId: string) {
  const graph = await getDependencyGraph(organizationId);
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  if (!nodeMap.has(serviceId)) throw notFound('Service');

  const upstreamAdj = new Map<string, string[]>();
  const downstreamAdj = new Map<string, string[]>();

  for (const edge of graph.edges) {
    // source depends on target => target is upstream of source; source is downstream impacted by target
    if (!upstreamAdj.has(edge.sourceServiceId)) upstreamAdj.set(edge.sourceServiceId, []);
    upstreamAdj.get(edge.sourceServiceId)!.push(edge.targetServiceId);

    if (!downstreamAdj.has(edge.targetServiceId)) downstreamAdj.set(edge.targetServiceId, []);
    downstreamAdj.get(edge.targetServiceId)!.push(edge.sourceServiceId);
  }

  const bfs = (startId: string, adj: Map<string, string[]>, maxDepth = 4) => {
    const visited = new Set<string>([startId]);
    const queue: Array<{ id: string; depth: number; path: string[] }> = [
      { id: startId, depth: 0, path: [startId] },
    ];
    const results: Array<{ id: string; name: string; status: string; depth: number; path: string[] }> = [];

    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (curr.depth >= maxDepth) continue;
      for (const nextId of adj.get(curr.id) ?? []) {
        if (visited.has(nextId)) continue;
        visited.add(nextId);
        const node = nodeMap.get(nextId);
        if (!node) continue;
        const nextPath = [...curr.path, nextId];
        results.push({
          id: node.id,
          name: node.name,
          status: node.currentStatus,
          depth: curr.depth + 1,
          path: nextPath.map((pid) => nodeMap.get(pid)?.name ?? pid),
        });
        queue.push({ id: nextId, depth: curr.depth + 1, path: nextPath });
      }
    }
    return results;
  };

  return {
    serviceId,
    serviceName: nodeMap.get(serviceId)!.name,
    upstream: bfs(serviceId, upstreamAdj),
    downstreamImpacted: bfs(serviceId, downstreamAdj),
  };
}

/**
 * Returns connected services within maxHops (undirected) and human-readable paths
 * for deterministic incident correlation.
 */
export async function findConnectedServices(
  organizationId: string,
  serviceId: string,
  maxHops = 2,
): Promise<Map<string, string>> {
  const graph = await getDependencyGraph(organizationId);
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n.name]));
  const adj = new Map<string, string[]>();

  for (const edge of graph.edges) {
    if (!adj.has(edge.sourceServiceId)) adj.set(edge.sourceServiceId, []);
    if (!adj.has(edge.targetServiceId)) adj.set(edge.targetServiceId, []);
    adj.get(edge.sourceServiceId)!.push(edge.targetServiceId);
    adj.get(edge.targetServiceId)!.push(edge.sourceServiceId);
  }

  const paths = new Map<string, string>();
  const visited = new Set<string>([serviceId]);
  const queue: Array<{ id: string; depth: number; path: string[] }> = [
    { id: serviceId, depth: 0, path: [nodeMap.get(serviceId) ?? serviceId] },
  ];

  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (curr.depth >= maxHops) continue;
    for (const nextId of adj.get(curr.id) ?? []) {
      if (visited.has(nextId)) continue;
      visited.add(nextId);
      const nextPath = [...curr.path, nodeMap.get(nextId) ?? nextId];
      paths.set(nextId, nextPath.join(' → '));
      queue.push({ id: nextId, depth: curr.depth + 1, path: nextPath });
    }
  }
  return paths;
}
