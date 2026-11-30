# Deployment readiness

This repository is prepared for hosted rollout. The owner explicitly authorized and the current RevHub Supabase project has received the database migrations. No application hosting target or deployment has been selected or performed.

## Hosting decision criteria

Choose a host only after the owner reviews: region and latency to Supabase, private/network access requirements, secret manager support, TLS termination, health checks, log retention/redaction, backup/restore ownership, incident coverage, scaling limits, and monthly cost. No provider is selected here.

## Environment separation

Use separate hosted Supabase projects for development/staging and production. This backend accepts only HTTPS, non-local Supabase URLs in every environment; the frontend contains no database credentials or database tooling. Inject all values through the host's secret manager; never add real credentials to source control, CI, images, or frontend variables.

### Runtime configuration still required

- Frontend: `VITE_API_URL` points to the deployed HTTPS backend origin plus `/api`.
- Backend core: `NODE_ENV=production`, `PORT`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `WEB_ORIGIN` (the exact deployed frontend origin).
- Payments: both `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`; keep `PAYMENT_SKIP_VERIFY=false`. Register the backend's `POST /api/payments/webhook` endpoint for the payment and refund events handled by the app.
- AI: choose `LLM_PROVIDER=google` with `GOOGLE_AI_API_KEY`, or `LLM_PROVIDER=openrouter` with `OPENROUTER_API_KEY`; configure `CHAT_DB_ROLE_JWT` as the separately signed, expiring `revhub_chatbot_reader` token described in `LLM_SETUP.md`. An Admin must select a real model and enable chatbot settings after deployment.
- Supabase Auth: configure production Site URL, the exact `/reset-password` redirect allowlist, SMTP delivery, and leaked-password protection. The current security advisor reports leaked-password protection disabled; this setting must be enabled in Supabase Auth before production.

The Supabase URL/key pair alone is not sufficient to activate payments, reset emails, or AI. No secrets are needed in the frontend except the public backend URL.

## Staged rollout gates

1. Select and review the host and region; configure TLS, health checks, redacted logs, alerting, and a named incident owner.
2. Deploy an immutable API image to staging only after the product/privacy decisions and security review are complete.
3. For future schema changes, use the controlled Supabase migration workflow with compatibility review and a backup/restore rehearsal. The current project's migration set is already applied.
4. Run smoke tests for auth/profile role derivation, catalog filtering, concurrent holds, checkout idempotency, order transitions, and Seller assignment boundaries.
5. Collect owner acceptance and document monitoring/rollback ownership. Production rollout requires a separate plan and explicit authorization.

## Release gates

- Personal checkout data purpose, retention, deletion and consent approved.
- Checkout contract, zero/known fee policy, and deposit semantics approved.
- Favorites/cart persistence and staff CRM writes, approvals, settings writes, staff provisioning/handover use the current API and audited database mutation paths; re-review these paths alongside the database migrations before hosted rollout.
- Security review complete; API and database checks pass against an isolated staging project.
- Staging acceptance signed off; backups/restoration rehearsed; monitoring and incident owner assigned.
- CI green and image contents checked for absence of `.env`, test tokens and service-role credentials.

No hosted deployment has occurred; staging and production credentials must remain separate. The migrations have been applied to the currently authorized Supabase project, not to any separate future staging/production project.
