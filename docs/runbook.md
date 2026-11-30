# Operations runbook

## Start the API

1. Configure `.env` from `.env.example` with the HTTPS URL and keys for a hosted, non-production Supabase project. Local Supabase URLs are rejected in all environments.
2. Keep the service-role key on the backend. Set `WEB_ORIGIN` to the frontend origin.
3. Configure frontend `VITE_API_URL=http://localhost:3001/api` and start the API with `npm run start:dev`.
4. Confirm `/health/live`, `/health/ready`, and `/openapi.json`; `/docs` serves Swagger.

## Schema and data safety

The API uses the configured hosted Supabase project's actual data. This repository does not run database resets, seeds, or database integration tests. Apply `supabase/migrations/` only via a reviewed migration process after backup and compatibility checks. Use separate hosted projects for development/staging and production; never test destructive behavior against production.

## Health and incidents

- `GET /health/live` confirms the process can answer requests.
- `GET /health/ready` checks database connectivity and returns a sanitized status.
- Use `X-Request-Id` to correlate an API error with logs. Do not log tokens, identity numbers, phone/address payloads, or raw Supabase errors.

Checkout charges the configured Stripe deposit and reconciles payment state only through verified Stripe webhooks. Use Stripe test mode for staging. The AI assistant is a separate external-provider integration and should be enabled only after a backend provider key, a valid reader JWT, and an Admin-selected model are configured. Never test a production payment with test-mode assumptions.
