# Verification results

Last verified: 2026-10-22 (local workspace only).

## Passed

- `npm run build` — NestJS production build completed.
- `npm run lint` — TypeScript typecheck completed.
- `npm test -- --runInBand` — 7 suites passed; 23 tests passed. Ten integration suites were skipped because this command does not start the local integration harness (15 tests skipped).
- `npm run test:node` — 12 policy/config/error-mapping tests passed.
- `npm run test:local` — 9 suites and 14 tests passed against local Supabase. This includes concurrent duplicate checkout idempotency and existing customer/seller/admin authorization cases. The runner creates and cleans its local fixtures.
- `docker build -t revhub-be:local-check .` — completed successfully.
- Container smoke — runtime user was `node`; `/app/.env` was absent; `/health/live` returned `ok`; OpenAPI documented auth security; unauthenticated `/api/auth/me` returned 401. The temporary container was stopped after the checks.

## Not verified / blocked

- `npm run db:test` in `../revhub` was retried. It stopped during `db:seed-users`: local Supabase returned HTTP 403 `Missing signature` for the Auth Admin API. SQL policy and concurrency tests were not reached by this attempt. Check that the frontend `.env` `SUPABASE_URL` and service-role key match the currently running local Supabase, then rerun `npm run db:test`.
- Container `/health/ready` against Supabase was not exercised in the container smoke. Local API integration did run against the local Supabase project.
- No staging/production credentials, project, migration, hosting account, payment provider, or deployment was used.
