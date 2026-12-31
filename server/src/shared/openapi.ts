export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'SentinelOps API',
    version: '1.0.0',
    description:
      'Multi-tenant Intelligent Operations & Incident Management Platform REST API. All timestamps are ISO-8601 UTC. Tenant routes require Authorization Bearer JWT plus X-Organization-Id (unless :orgId is in the route path).',
  },
  servers: [{ url: '/api/v1', description: 'API v1' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      ingestionKey: { type: 'apiKey', in: 'header', name: 'X-Ingestion-Key' },
    },
    schemas: {
      ErrorEnvelope: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              details: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { field: { type: 'string' }, message: { type: 'string' } },
                },
              },
            },
          },
          requestId: { type: 'string' },
        },
      },
    },
  },
  paths: {
    '/auth/register': { post: { tags: ['Auth'], summary: 'Register user account' } },
    '/auth/login': { post: { tags: ['Auth'], summary: 'Authenticate and issue session' } },
    '/auth/refresh': { post: { tags: ['Auth'], summary: 'Rotate refresh session cookie' } },
    '/auth/logout': { post: { tags: ['Auth'], summary: 'Revoke current refresh session' } },
    '/auth/me': { get: { tags: ['Auth'], summary: 'Current user & active organizations', security: [{ bearerAuth: [] }] } },
    '/auth/change-password': { post: { tags: ['Auth'], summary: 'Change password and revoke all sessions', security: [{ bearerAuth: [] }] } },
    '/organizations': {
      get: { tags: ['Organizations'], summary: 'List caller organizations', security: [{ bearerAuth: [] }] },
      post: { tags: ['Organizations'], summary: 'Create organization (caller becomes admin)', security: [{ bearerAuth: [] }] },
    },
    '/organizations/{orgId}': {
      get: { tags: ['Organizations'], summary: 'Get organization settings', security: [{ bearerAuth: [] }] },
      patch: { tags: ['Organizations'], summary: 'Update organization settings (Admin)', security: [{ bearerAuth: [] }] },
    },
    '/organizations/{orgId}/members': {
      get: { tags: ['Memberships'], summary: 'List organization members', security: [{ bearerAuth: [] }] },
    },
    '/organizations/{orgId}/members/invite': {
      post: { tags: ['Memberships'], summary: 'Invite/add member with role (Admin)', security: [{ bearerAuth: [] }] },
    },
    '/organizations/{orgId}/members/{membershipId}': {
      patch: { tags: ['Memberships'], summary: 'Update role/status (Admin; immediate enforcement)', security: [{ bearerAuth: [] }] },
      delete: { tags: ['Memberships'], summary: 'Remove member (Admin; evicts Socket.IO room)', security: [{ bearerAuth: [] }] },
    },
    '/services': {
      get: { tags: ['Services'], summary: 'List organization services', security: [{ bearerAuth: [] }] },
      post: { tags: ['Services'], summary: 'Register HTTP service with SSRF check (SRE/Admin)', security: [{ bearerAuth: [] }] },
    },
    '/services/{id}': {
      get: { tags: ['Services'], summary: 'Get service detail', security: [{ bearerAuth: [] }] },
      patch: { tags: ['Services'], summary: 'Update service (SRE/Admin)', security: [{ bearerAuth: [] }] },
      delete: { tags: ['Services'], summary: 'Delete service (SRE/Admin)', security: [{ bearerAuth: [] }] },
    },
    '/services/{id}/check-now': {
      post: { tags: ['Services'], summary: 'Queue immediate health check (SRE/Admin)', security: [{ bearerAuth: [] }] },
    },
    '/services/{id}/checks': {
      get: { tags: ['Services'], summary: 'Paginated health-check history (cursor)', security: [{ bearerAuth: [] }] },
    },
    '/services/{id}/metrics': {
      get: { tags: ['Metrics'], summary: 'Query service metric samples', security: [{ bearerAuth: [] }] },
    },
    '/services/{id}/impact': {
      get: { tags: ['Topology'], summary: 'Upstream & downstream impact analysis', security: [{ bearerAuth: [] }] },
    },
    '/dependencies/graph': {
      get: { tags: ['Topology'], summary: 'Service dependency graph nodes & edges', security: [{ bearerAuth: [] }] },
    },
    '/dependencies': {
      get: { tags: ['Topology'], summary: 'List dependency edges', security: [{ bearerAuth: [] }] },
      post: { tags: ['Topology'], summary: 'Add dependency edge (SRE/Admin)', security: [{ bearerAuth: [] }] },
    },
    '/ingest/metrics': {
      post: { tags: ['Ingestion'], summary: 'Ingest metrics via scoped per-service API key', security: [{ ingestionKey: [] }] },
    },
    '/ingestion-keys': {
      get: { tags: ['Ingestion'], summary: 'List hashed ingestion keys (SRE/Admin)', security: [{ bearerAuth: [] }] },
      post: { tags: ['Ingestion'], summary: 'Create scoped ingestion key (plaintext shown once)', security: [{ bearerAuth: [] }] },
    },
    '/metrics/catalogue': {
      get: { tags: ['Metrics'], summary: 'Metric catalogue with units & caveats', security: [{ bearerAuth: [] }] },
    },
    '/metrics/query': {
      get: { tags: ['Metrics'], summary: 'Multi-service metric sample query', security: [{ bearerAuth: [] }] },
    },
    '/alert-rules': {
      get: { tags: ['Alert Rules'], summary: 'List alert rules', security: [{ bearerAuth: [] }] },
      post: { tags: ['Alert Rules'], summary: 'Create static/baseline/multi-signal rule (SRE/Admin)', security: [{ bearerAuth: [] }] },
    },
    '/alert-rules/preview': {
      post: { tags: ['Alert Rules'], summary: 'Preview draft rule against historical/sample data', security: [{ bearerAuth: [] }] },
    },
    '/alerts': {
      get: { tags: ['Alerts'], summary: 'Filter/list alerts (cursor paginated)', security: [{ bearerAuth: [] }] },
    },
    '/alerts/{id}/acknowledge': { post: { tags: ['Alerts'], summary: 'Acknowledge alert (SRE/Admin)', security: [{ bearerAuth: [] }] } },
    '/alerts/{id}/resolve': { post: { tags: ['Alerts'], summary: 'Resolve alert (SRE/Admin)', security: [{ bearerAuth: [] }] } },
    '/alerts/{id}/suppress': { post: { tags: ['Alerts'], summary: 'Suppress alert (SRE/Admin)', security: [{ bearerAuth: [] }] } },
    '/incidents': {
      get: { tags: ['Incidents'], summary: 'List incidents (cursor paginated)', security: [{ bearerAuth: [] }] },
      post: { tags: ['Incidents'], summary: 'Create manual incident (SRE/Admin)', security: [{ bearerAuth: [] }] },
    },
    '/incidents/{id}': {
      get: { tags: ['Incidents'], summary: 'Incident detail with linked alerts & immutable timeline', security: [{ bearerAuth: [] }] },
      patch: { tags: ['Incidents'], summary: 'Update incident metadata (SRE/Admin or assigned Dev)', security: [{ bearerAuth: [] }] },
    },
    '/incidents/{id}/acknowledge': {
      post: { tags: ['Incidents'], summary: 'Acknowledge incident', security: [{ bearerAuth: [] }] },
    },
    '/incidents/{id}/status': {
      patch: { tags: ['Incidents'], summary: 'Transition incident state machine', security: [{ bearerAuth: [] }] },
    },
    '/incidents/{id}/assign': {
      post: { tags: ['Incidents'], summary: 'Assign incident owner (SRE/Admin)', security: [{ bearerAuth: [] }] },
    },
    '/incidents/{id}/events': {
      get: { tags: ['Incidents'], summary: 'Immutable timeline events (cursor)', security: [{ bearerAuth: [] }] },
      post: { tags: ['Incidents'], summary: 'Append comment/action note', security: [{ bearerAuth: [] }] },
    },
    '/incidents/{id}/postmortem': {
      put: { tags: ['Incidents'], summary: 'Save structured blameless postmortem', security: [{ bearerAuth: [] }] },
    },
    '/incidents/{id}/export': {
      get: { tags: ['Incidents'], summary: 'Export incident/postmortem report (markdown/json)', security: [{ bearerAuth: [] }] },
    },
    '/analytics/overview': {
      get: { tags: ['Analytics'], summary: 'Command Center summary snapshot', security: [{ bearerAuth: [] }] },
    },
    '/analytics/reliability': {
      get: { tags: ['Analytics'], summary: 'MTTA, MTTR, availability, SLA compliance & error budget', security: [{ bearerAuth: [] }] },
    },
    '/audit-logs': {
      get: { tags: ['Audit'], summary: 'Read append-only audit logs (Admin/Auditor)', security: [{ bearerAuth: [] }] },
    },
    '/notifications': {
      get: { tags: ['Notifications'], summary: 'List user-scoped notifications', security: [{ bearerAuth: [] }] },
    },
    '/on-call-policies': {
      get: { tags: ['On-Call'], summary: 'List on-call escalation policies', security: [{ bearerAuth: [] }] },
      post: { tags: ['On-Call'], summary: 'Create on-call policy (SRE/Admin)', security: [{ bearerAuth: [] }] },
    },
    '/suppressions': {
      get: { tags: ['Suppressions'], summary: 'List alert suppression windows', security: [{ bearerAuth: [] }] },
      post: { tags: ['Suppressions'], summary: 'Create suppression window (SRE/Admin)', security: [{ bearerAuth: [] }] },
    },
    '/system/metrics': {
      get: { tags: ['Observability'], summary: 'Internal API/queue/worker/socket metrics (Admin)', security: [{ bearerAuth: [] }] },
    },
  },
};
