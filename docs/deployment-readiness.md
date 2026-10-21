# Deployment readiness

This repository is prepared for a later hosted rollout. This plan does not authorize a hosting account, hosted deployment, production Supabase credentials, production migration, or payment processing.

## Hosting decision criteria

Choose a host only after the owner reviews: region and latency to Supabase, private/network access requirements, secret manager support, TLS termination, health checks, log retention/redaction, backup/restore ownership, incident coverage, scaling limits, and monthly cost. No provider is selected here.

## Environment separation

Maintain separate local, staging, and production Supabase projects. Required API secret names are `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`, plus `WEB_ORIGIN`, `PORT`, and `NODE_ENV`. Local credentials come from the local Supabase CLI. Staging/production values must be injected only through the eventual host's secret manager; never add them to `.env`, CI, images, or frontend variables.

## Staged rollout gates

1. Select and review the host and region; configure TLS, health checks, redacted logs, alerting, and a named incident owner.
2. Deploy an immutable API image to staging only after the product/privacy decisions and security review are complete.
3. Apply database migrations through the existing controlled Supabase migration workflow; do not add production migrations from this API release without a compatibility review and backup/restore rehearsal.
4. Run smoke tests for auth/profile role derivation, catalog filtering, concurrent holds, checkout idempotency, order transitions, and Seller assignment boundaries.
5. Collect owner acceptance and document monitoring/rollback ownership. Production rollout requires a separate plan and explicit authorization.

## Release gates

- Personal checkout data purpose, retention, deletion and consent approved.
- Checkout contract, zero/known fee policy, and deposit semantics approved.
- Favorites/cart persistence and staff CRM writes, approvals, settings writes, staff provisioning/handover have supported transactional schema/RPC paths or remain visibly disabled.
- Security review complete; local API and database concurrency checks pass.
- Staging acceptance signed off; backups/restoration rehearsed; monitoring and incident owner assigned.
- CI green and image contents checked for absence of `.env`, test tokens and service-role credentials.

The current API leaves unsupported persistence and staff mutations read-only. No actual deployment has occurred.
