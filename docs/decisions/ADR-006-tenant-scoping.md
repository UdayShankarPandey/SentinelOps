# ADR-006: Tenant Scoping & Optional Transactions

- **Date:** 2026-12-31
- **Status:** Accepted

## Context
A single missing `organizationId` filter could leak tenant data across organizations.

## Decision
Never trust `organizationId`, `role`, or `actorId` from request payloads. Resolve membership fresh from MongoDB on every request (`req.tenant`), require `organizationId` on every tenant-owned schema and repository query, verify cross-references belong to the same org, return `404` for cross-tenant resource lookups, and rely primarily on atomic single-document operations + partial unique indexes (using `withOptionalTransaction` when running against a replica set / mongos).

## Consequences
Immediate enforcement of role changes/revocations, strong negative cross-tenant guarantees, and safe compatibility across both standalone test DBs and production replica sets.
