# Operations runbook

## Local start

1. Start the existing local Supabase project from `../revhub` with `npm run db:start`.
2. Obtain local keys from `supabase status`; use only local credentials.
3. Copy `.env.example` to `.env`, fill local keys, and set the frontend origin.
4. Run `npm ci`, `npm run build`, `npm test -- --runInBand`, then `npm run start:dev`.
5. Confirm `/health/live`, `/health/ready`, and `/openapi.json`. Swagger UI is available at `/docs` outside production.

## Health interpretation

- `GET /health/live` confirms the process can answer requests.
- `GET /health/ready` makes a minimal `system_configs` query using the server client; it returns only `ok` or a sanitized unavailable response.

## Incident checks

Use `X-Request-Id` to correlate a sanitized API error with application logs. Logs include request ID, status and stable error code only; they must not include bearer tokens, identity numbers, phone/address payloads, or raw Supabase errors. For Supabase outages, verify local/host network reachability and secret-manager injection without printing secret values.

## Staff/API limits

CRM, approval, settings, and audit reads are available by role/assignment. Mutations that lack an existing atomic business RPC are intentionally deferred. Checkout currently stores no personal delivery or identity fields and uses zero deposit and empty fees; do not represent the API as a complete retail checkout until product decisions are approved.
