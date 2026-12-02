# RevHub backend

## Payment environment

`STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are backend-only. For local UI flow without Stripe, set `PAYMENT_SKIP_VERIFY=true` with `NODE_ENV=development`; this opens a local payment simulation and logs a warning whenever its verification bypass runs. The setting defaults to `false`, and startup rejects it in production. When using Stripe, configure both Stripe variables and set `PAYMENT_SKIP_VERIFY=false`. Hosted Checkout posts signed events to `/api/payments/webhook`; configure the webhook for `checkout.session.completed` and `checkout.session.expired`.

The marked `TODO(payment-verify)` in `src/payments/payments.service.ts` is the single temporary result-check bypass. Replace it with real payment result verification before deploying. Never bypass raw webhook signature validation, session/order association, amount/currency checks, or event deduplication.

NestJS API for the RevHub motorcycle marketplace. The frontend uses this API for customer authentication, catalog and vehicle data, favorites, cart, checkout reservations, order history, seller workflows, admin operations, and the optional motorcycle-advisor chatbot.

## Setup

The backend connects to a hosted Supabase project in every environment; local Supabase instances are not supported. Copy `.env.example` to `.env`, then set the project's HTTPS URL, anon key, service-role key, and the frontend origin (`WEB_ORIGIN`, normally `http://localhost:3000` for local frontend development). Use a non-production Supabase project while developing. Never expose the service-role key in the frontend.

Install dependencies, run `npm run build`, and start the API with `npm run start:dev`. Set frontend `VITE_API_URL=http://localhost:3001/api`. Health checks are `/health/live` and `/health/ready`; API docs are `/docs` and `/openapi.json`.

The SQL migrations under `supabase/migrations/` define the required schema and database functions. Apply them to the hosted project only through the project's reviewed migration workflow; this repository does not reset or seed a database.

## API capabilities

- Auth: signup, signin, refresh, signout, current profile; role enforcement is derived from the server-side profile.
- Catalog: model listing/detail/reviews and inventory availability.
- Customer: profile, persistent favorites/cart, checkout reservation, order history/detail, review submission.
- Seller: scoped inventory/holds, assigned orders and status transitions, CRM leads/tasks/outcomes, approval requests.
- Admin: products, vehicle inventory, customers/orders, staff provisioning and handover/deactivation, settings, approval decisions and audit history.
- Chatbot: public sessions and advice, with admin provider/model settings, quota controls, and catalog tools. The chatbot remains unavailable until its runtime database access and enablement are configured.

All writes use authenticated API operations and server-side validation. Staff mutations use an atomic audited database function. Checkout requires an `Idempotency-Key`; it reserves authoritative inventory, creates a Stripe Sandbox (or local dev demo) deposit session, and assigns new orders to a seller when one is active. All vehicle handovers take place in person at the showroom (`deliveryMethod: 'STORE'`).

## Configuration and safety

The service-role key is server-only. Supabase URLs must use HTTPS and a non-local host in all environments; CORS is restricted to `WEB_ORIGIN`, which must use HTTPS in production. DTO validation rejects unknown fields. The application reads and writes the configured hosted project's data.
