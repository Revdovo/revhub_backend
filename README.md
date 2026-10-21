# RevHub backend

Standalone NestJS 11 API for the existing RevHub Supabase project. The frontend stays on its mock service adapters while this backend is developed.

## Runtime

- Node.js 24 LTS (selected from the implementation environment); NestJS 11 and TypeScript 5.9.
- Supabase JS is used only in server code. The service-role key never goes to the browser or logs.
- The project commits `package-lock.json`; use `npm ci` for repeatable installs.

## Local setup

1. Start the frontend repository's local Supabase stack from `../revhub` with `npm run db:start` and apply its migrations.
2. Read local API keys from `supabase status`; never use staging or production credentials for local work.
3. Copy `.env.example` to `.env` and replace the local placeholders with the local Supabase anon and service-role keys. Set `WEB_ORIGIN` to the local frontend origin.
4. Install dependencies, run `npm run build`, `npm test -- --runInBand`, then `npm run start:dev`.
5. Liveness is `GET /health/live`, readiness is `GET /health/ready`, API routes use `/api`, local Swagger UI is `/docs`, and the machine-readable schema is `/openapi.json`.

Configuration rejects missing values, invalid ports/URLs, non-local Supabase URLs outside production, and non-HTTPS production URLs/origins. JSON bodies are limited to 64 KiB; DTOs reject unknown fields. Database IDs are validated as PostgreSQL UUID-shaped values, including existing IDs whose version/variant bits are not RFC-conforming. CORS allows only the configured web origin.

## API slices

- Public catalog: `GET /api/catalog/models`, `/api/catalog/models/:id`, and `/api/catalog/models/:id/reviews`.
- Auth: `GET /api/auth/me`; customer profile, order history, review creation, and checkout are scoped to the authenticated Supabase user.
- Seller/Admin inventory and holds: `/api/inventory`, `/api/inventory/vin/:vin`, and `/api/staff/vehicles/:vehicleId/holds`; lifecycle changes call `hold_vehicle` and `release_hold`.
- Checkout requires an `Idempotency-Key`, and uses `create_order`; order state changes use `transition_order` and the existing status enum.
- Staff CRM, task, approval, audit, and settings endpoints are read-only. CRM writes, approval decisions, settings writes, and staff lifecycle operations are deferred because the current schema has no atomic business RPC that couples these mutations with audit logging or safe auth/profile provisioning.

## Product/schema limitations

Favorites and cart have no persisted representation. Checkout does not accept or persist a name, phone, identity number, province, or delivery address. The API currently creates orders with zero deposit and empty fee/checkout snapshots; deposit and fee semantics require product approval. Seller hold expiry is sourced from `seller_hold_hours` inside the existing RPC (48 hours by current migration), not the prototype's four-hour default. The current API does not process money or introduce `PAID`/`REFUNDED` states.

## Verification

- `npm run test:node` runs the 12 policy/config/SQLSTATE tests.
- `npm test -- --runInBand` runs unit tests; local-dependent suites are skipped unless `REVHUB_API_URL` and fixture variables are set.
- `npm run test:local` builds the backend, obtains local Supabase credentials in memory, provisions temporary local fixtures, runs integration/smoke tests, and cleans the created order/vehicle fixtures.
- `npm run db:test` in `../revhub` runs the existing SQL policy and concurrency suite. Its latest attempt stopped during user seeding with Supabase HTTP 403 `Missing signature`; the SQL suite was not reached. Check local `.env` credentials against the running Supabase project before retrying.
- The Docker image was built and smoke-checked locally as non-root. Results and the current SQL-test blocker are in `docs/verification.md`.

No staging/production project, credentials, migrations, or deployment are part of this work.
