# Chatbot setup and known limits

The chatbot is opt-in at runtime through `chatbot_settings.enabled`. It uses the anon key for public catalog reads and a dedicated `revhub_chatbot_reader` JWT for the allowlisted `chatbot_runtime_settings()` function. The chatbot service does not use the service-role client. The admin-only settings endpoints use the existing backend service-role client for settings reads and call a restricted transactional update function; the database function independently checks `user_profiles.role = 'ADMIN'` and writes the audit row atomically. Provider keys remain in backend environment variables. No provider call was made while building or auditing this feature.

## Environment

Copy `.env.example` to `.env` and keep `.env` out of source control. Existing Supabase and web settings remain required by the application.

| Variable | Purpose |
|---|---|
| `CHATBOT_ENABLED` | Global backend kill switch. Set false to stop chatbot responses. |
| `LLM_PROVIDER` | Development/default provider (`mock`, `google`, or `openrouter`). Admin-selected provider is stored separately. |
| `LLM_DEFAULT_MODEL` | Optional backend default model ID; obtain the exact ID from provider model listing. Do not guess it. |
| `GOOGLE_AI_BASE_URL`, `GOOGLE_AI_API_KEY` | Google API key is required; base URL is optional and defaults to `https://generativelanguage.googleapis.com/v1beta`. The key is sent in `x-goog-api-key`, never in URL. |
| `OPENROUTER_BASE_URL`, `OPENROUTER_API_KEY` | OpenAI-compatible endpoint and bearer key. For a proxy, use its origin plus `/v1`, for example `https://proxy.example/v1`; the backend appends `/models` and `/chat/completions`. Do not include either route in the env URL. |
| `LLM_DAILY_REQUEST_CAP` | In-memory daily request ceiling, default 18, Pacific time. Resets on process restart. |
| `CHAT_MAX_MESSAGE_LENGTH` | Maximum user message size, default 1,200 characters. |
| `CHAT_DB_ROLE_JWT` | Server-only, project-signed Supabase JWT with three segments, `role=revhub_chatbot_reader`, and a future `exp`; grants execution of the settings reader only. Never put it in frontend configuration or logs. Rotate it before expiry; missing, malformed, expired, or incorrectly scoped tokens fail closed and are reported by chatbot status. |

For an OpenAI-compatible LLM endpoint, set `OPENROUTER_BASE_URL` to its API base URL (normally ending in `/v1`) and `OPENROUTER_API_KEY` to its bearer key. This is not a persistent connection: the backend makes a normal HTTPS request for each model-list or chat operation. Calls connect directly to this API base URL; the backend does not require a separate `HTTPS_PROXY` setting. Node uses the operating system's trusted CA certificates for TLS validation. On Windows, Node can trust certificates installed in the Windows certificate store; TLS checks remain enabled. Restart the backend after changing environment settings. Select the provider and model in the admin page. Model IDs can also be entered manually if model discovery is temporarily unreachable; saving settings no longer depends on the provider being online. The actual model ID is validated by the provider when a chat request is made. `LLM_PROVIDER` is only a default; the saved `chatbot_settings.provider` takes precedence.

The admin page exposes fallback provider/model settings. The fallback gets at most one additional generation call, and that attempt consumes the same global quota. Model-list failures show safe diagnostics for rejected keys, endpoint 404, quota, upstream/network, malformed requests, and invalid OpenAI-compatible responses. These messages never include the key or provider response body.

`CHAT_DB_ROLE_JWT` needs a JWT signed for the project's Supabase database API with `role=revhub_chatbot_reader`. The migration creates a NOLOGIN, non-inheriting role, removes its existing table/function grants and memberships, grants it to `authenticator`, and grants execution only on the settings reader. The JWT remains a backend secret; do not use the service-role token for the chatbot reader. Without a correctly signed JWT, settings fail closed: the API returns only a fixed not-ready message, with no recommendations or provider request. Use a short, managed expiry and rotate the env value before expiry.

## Migration and smoke test

The settings, public catalog allowlist, and catalog ACL migrations have been applied to the connected Supabase project. Their local files are `20261118091332_chatbot_settings.sql`, `20261118091353_chatbot_public_catalog.sql`, and `20261118091528_restrict_chatbot_catalog_columns.sql`.

After configuring `CHAT_DB_ROLE_JWT`, restart the backend, sign in as an ADMIN, visit `/staff/admin/chatbot`, load a model from the backend's provider list, and save settings. The database setting remains disabled until explicitly enabled. No automated test or build calls a real provider. A provider smoke test script is not included yet; verify credentials manually with one model-list call and one chat request using fictional measurements. Google AI Studio free-tier data may be used to improve Google's products, so never use real personal information while testing.

To roll back this migration manually, after making a backup and confirming no chatbot requests are running, execute:

```sql
begin;
revoke revhub_chatbot_reader from authenticator;
drop function if exists public.admin_update_chatbot_settings(uuid, integer, boolean, text, text, numeric, integer, text, text);
drop function if exists public.chatbot_runtime_settings();
drop table if exists public.chatbot_settings;
revoke usage on schema public from revhub_chatbot_reader;
drop role revhub_chatbot_reader;
commit;
```

The role is intentionally retained until its grants and the functions/table are removed.

Verify direct grants before enabling the chat:

```sql
select
  has_table_privilege('revhub_chatbot_reader', 'public.chatbot_settings', 'select') as reader_can_select_table,
  has_function_privilege('revhub_chatbot_reader', 'public.chatbot_runtime_settings()', 'execute') as reader_can_read_runtime_settings,
  has_function_privilege('revhub_chatbot_reader', 'public.admin_update_chatbot_settings(uuid,integer,boolean,text,text,numeric,integer,text,text)', 'execute') as reader_can_update_settings,
  has_table_privilege('anon', 'public.chatbot_settings', 'select') as anon_can_select_table,
  has_table_privilege('authenticated', 'public.chatbot_settings', 'update') as user_can_update_table;
```

Expected values are `false, true, false, false, false` in that order.

## Current safeguards and limitations

- Fixed out-of-scope response; no order, payment, booking, warranty, contact capture, or lead creation tools exist.
- Requests are bounded by 20 per IP per minute, five active sessions per IP, 20 messages per session, 30-minute session lifetime, a 5,000-session process cap, and bounded idempotency storage. These limits are process-local and do not coordinate multiple instances.
- Provider quota counts chat attempts and admin model-list calls, including failed provider calls, and uses America/Los_Angeles dates. It is process-local; restart or horizontal scaling resets/splits usage. A per-provider circuit opens after repeated transient failures, on auth/model errors, or after 429 until the next Pacific day; its state is also process-local. Session/IP daily limits and challenge/captcha are not implemented.
- One generation call is attempted per turn; a configured fallback may use one more, subject to the same quota. The user message and measurements are not sent to the provider. The provider only receives a backend-authored answer containing public model names. Its output is used only if it exactly matches that answer after whitespace normalization; all other output degrades to the backend template.
- The engine only filters by budget. Fit tier remains `UNKNOWN` for every model until thresholds and data are calibrated. It does not infer inseam from height, enforce licensing/payload constraints, or implement the requested three-tier scoring.
- Public catalog reading uses anon key. A deployed RLS policy permits anon to read active, non-deleted models, with column privileges restricted to the chatbot's public recommendation fields. When access is denied, the chatbot degrades with no recommendations.
- Session state and counters are volatile. Public catalog results are cached for 15 seconds and model lists for five minutes. LLM output cannot add claims because it must match the backend template exactly.

## Data coverage for suitability

Frontend's declared `VehicleSpecs` fields include `engineCc`, `seatHeightMm`, `wetWeightKg`, `curbWeightKg`, `curbWeightOptionsKg`, `seatHeightOptionsMm`, `lengthMm`, `widthMm`, `heightMm`, `dimensionOptionsMm`, `wheelbaseMm`, `groundClearanceMm`, `frontTire`, `rearTire`, `fuelConsumptionL100km`, `brakeType`, `trunkVolumeL`, `fuelTankL`, and `maxPower`. Backend's existing required-spec helper checks curb/wet weight, dimensions, wheelbase, seat height, ground clearance, fuel tank for non-electric models, and tire sizes. Existing model categories are `SCOOTER`, `UNDERBONE`, `MANUAL`, `ELECTRIC`.

The current schema has no normalized published payload limit (kg), rider ergonomics/seat width, suspension sag, reach, storage use cases, style tags, rider height/inseam suitability, or verified source/date for each spec. Propose later adding curated `specs` JSON keys or a staff-maintained advisory profile only after approval; this change adds no such fields. Existing descriptions/highlights are unstructured and should not be treated as verified fit data.

Verified-spec migrations also use variant keys such as `curbWeightOptionsKg`, `wetWeightOptionsKg`, `seatHeightOptionsMm`, `heightOptionsMm`, `dimensionOptionsMm`, and `groundClearanceOptionsMm`, plus provenance keys such as `physicalSpecsSourceUrl`, `physicalSpecsSourceName`, `sourceUrl`, `sourceName`, `specsCheckedAt`, and `modelYearVerified`. Actual per-model key presence varies; a union of JSON keys is not evidence that every model has a value.

## Repository survey

The API is NestJS with global bearer authentication/role guards. `AuthGuard` validates the bearer token with Supabase Auth, then loads `user_profiles.role`; the public `user_role` enum is `CUSTOMER`, `SELLER`, `ADMIN`. The frontend maps those to `CUST`, `SALE`, and `ADMIN`. CORS currently allows one `WEB_ORIGIN`; `helmet`, a 64 KiB JSON body limit, and global class-validator whitelist/forbid rules are enabled. There is no shared API rate limiter in the inspected API code. Existing staff writes record audit rows through the repository's `audit_logs` pattern.

The frontend is React + Vite + React Router, with `AppContext` and language state/i18n translations. Backend calls use a shared fetch API client which attaches the current bearer token. The live `revhub-data` schema was inspected through the authenticated Supabase integration: public chatbot catalog access is restricted by an active/non-deleted row policy and a narrow column grant; chatbot settings and conversation tables are not directly readable by anon/authenticated roles. Customer notifications have owner-only read/update policies. The chatbot uses the anon key for its catalog query and returns no recommendations if that policy/grant is missing.

## API contract

- `GET /api/chatbot/status` → `{ enabled, configured, message? }` (provider/model names are not returned)
- `POST /api/chatbot/sessions` → `{ sessionId, expiresInSeconds, status }`
- `POST /api/chatbot/messages` requires `Idempotency-Key` UUID and body `{ sessionId, message, slots? }` → `{ message, quickReplies, recommendations, signals }`
- `GET /api/admin/chatbot/settings` (ADMIN) → allowlisted settings and configured booleans only.
- `GET /api/admin/chatbot/settings/models?provider=...` (ADMIN) → provider model IDs/names.
- `PUT /api/admin/chatbot/settings` (ADMIN) → settings with optimistic `version` check.

The frontend renders message text as React text nodes and creates product links from returned product IDs; it does not interpret provider HTML or Markdown.
