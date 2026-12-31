# ADR-003: Short-Lived Access JWT + Rotating Hashed Refresh Sessions

- **Date:** 2026-12-31
- **Status:** Accepted

## Context
Long-lived JWTs in `localStorage` expose users to XSS token theft and prevent immediate revocation on logout or password change.

## Decision
Issue short-lived HS256 access JWTs (`15m`, pinned algorithm, validated `iss`/`aud`/`exp`) held strictly in React memory, paired with opaque refresh tokens stored only as SHA-256 hashes in MongoDB `refreshSessions`, delivered via `HttpOnly; SameSite=Lax` cookie (`Secure` in production) with `Origin` + double-submit `X-CSRF-Token` validation. Re-presenting a rotated/revoked refresh token triggers family-wide revocation and audit logging.

## Consequences
Limits blast radius of leaked access tokens, supports immediate logout/password-change revocation, and detects refresh token replay attacks.
