import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const isWindows = process.platform === 'win32';
const frontend = new URL('../../revhub/', import.meta.url);
const runSync = (command, args, options = {}) => {
  const executable = isWindows ? `${command}.cmd` : command;
  const result = spawnSync(executable, args, { encoding: 'utf8', shell: isWindows, ...options });
  if (result.status !== 0) {
    if (args[0] === 'jest') process.stderr.write((result.stdout + result.stderr).replace(/eyJ[A-Za-z0-9._-]{20,}/g, '[token-redacted]'));
    throw new Error(`${command} failed (status ${result.status ?? 'not started'}); details were suppressed to avoid printing local credentials.`);
  }
  return result.stdout + result.stderr;
};

const statusText = runSync('npx', ['supabase', 'status', '-o', 'env'], { cwd: frontend, stdio: ['ignore', 'pipe', 'ignore'] });
const envValues = Object.fromEntries(statusText.split(/\r?\n/).flatMap((line) => {
  const match = /^([A-Z_]+)="?([^"\r\n]+)"?$/.exec(line);
  return match ? [[match[1], match[2]]] : [];
}));
const supabaseUrl = envValues.SUPABASE_URL ?? envValues.API_URL ?? 'http://127.0.0.1:54321';
if (!['127.0.0.1', 'localhost', '::1'].includes(new URL(supabaseUrl).hostname)) throw new Error('Refusing to run local integration against a non-local Supabase URL.');
const anonKey = envValues.ANON_KEY;
const serviceKey = envValues.SERVICE_ROLE_KEY;
if (!anonKey || !serviceKey) throw new Error('Local Supabase keys are unavailable; no integration requests were made.');

const password = `${randomBytes(30).toString('base64url')}A1!`;
const localEnv = { ...process.env, NODE_ENV: 'development', SUPABASE_URL: supabaseUrl, SUPABASE_ANON_KEY: anonKey, SUPABASE_SERVICE_ROLE_KEY: serviceKey, WEB_ORIGIN: 'http://localhost:3000', REVHUB_DEMO_PASSWORD: password };
runSync('npm', ['run', 'db:seed-users'], { cwd: frontend, env: localEnv, stdio: ['ignore', 'pipe', 'ignore'] });

const apiBase = supabaseUrl.replace(/\/$/, '');
async function adminRequest(path, init = {}) {
  const response = await fetch(`${apiBase}${path}`, { ...init, headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json', ...init.headers } });
  if (!response.ok) throw new Error(`Local fixture setup failed (${response.status}); response body suppressed.`);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}
const users = (await adminRequest('/auth/v1/admin/users?page=1&per_page=1000')).users;
async function ensureUser(email, role, label) {
  let user = users.find((entry) => entry.email?.toLowerCase() === email.toLowerCase());
  if (!user) user = await adminRequest('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { role: 'ADMIN' } }) });
  else user = await adminRequest(`/auth/v1/admin/users/${user.id}`, { method: 'PUT', body: JSON.stringify({ password, email_confirm: true, user_metadata: { role: 'ADMIN' } }) });
  const profile = { id: user.id, role, full_name: label, phone: '0000000000', department: null, profile_data: { local_integration_fixture: true } };
  await adminRequest('/rest/v1/user_profiles?on_conflict=id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(profile) });
  return user;
}
async function login(email) {
  const response = await fetch(`${apiBase}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  if (!response.ok) throw new Error('Local fixture login failed; response body suppressed.');
  return (await response.json()).access_token;
}
const customerA = await ensureUser('customer@demo.revhub.local', 'CUSTOMER', 'Demo Customer');
const sellerA = await ensureUser('sales@demo.revhub.local', 'SELLER', 'Demo Seller');
const admin = await ensureUser('admin@demo.revhub.local', 'ADMIN', 'Demo Admin');
const customerB = await ensureUser('customer-b@integration.invalid', 'CUSTOMER', 'Integration Customer B');
const sellerB = await ensureUser('seller-b@integration.invalid', 'SELLER', 'Integration Seller B');

const variants = await adminRequest('/rest/v1/product_variants?select=id&deleted_at=is.null&limit=1');
if (!variants?.[0]?.id) throw new Error('No active product variant is seeded locally; run the frontend seed workflow first.');
const testVehicles = [];
let available = await adminRequest('/rest/v1/individual_vehicles?select=id,variant_id&status=eq.AVAILABLE&deleted_at=is.null&order=created_at.asc&limit=10');
for (let i = 0; available.length < 3 && i < 3; i++) {
  const created = await adminRequest('/rest/v1/individual_vehicles?select=id,variant_id', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ variant_id: variants[0].id, vin: `RHV${randomBytes(6).toString('hex').toUpperCase()}`, status: 'AVAILABLE' }) });
  const vehicle = Array.isArray(created) ? created[0] : created;
  testVehicles.push(vehicle.id);
  available = await adminRequest('/rest/v1/individual_vehicles?select=id,variant_id&status=eq.AVAILABLE&deleted_at=is.null&order=created_at.asc&limit=10');
}
if (available.length < 3) throw new Error('Could not prepare three local available vehicles for isolated hold/checkout tests.');

const checkoutVehicleResult = await adminRequest('/rest/v1/individual_vehicles?select=id,variant_id', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ variant_id: variants[0].id, vin: `RHV${randomBytes(6).toString('hex').toUpperCase()}`, status: 'AVAILABLE' }) });
const checkoutVehicle = Array.isArray(checkoutVehicleResult) ? checkoutVehicleResult[0] : checkoutVehicleResult;
testVehicles.push(checkoutVehicle.id);

const otherOrderResult = await adminRequest('/rest/v1/rpc/create_order', { method: 'POST', body: JSON.stringify({ p_buyer_id: customerB.id, p_variant_id: available[0].variant_id, p_idempotency_key: `local-cross-owner-${Date.now()}`, p_fees_snapshot: {}, p_checkout_snapshot: {}, p_deposit_amount: 0 }) });
const otherOrder = Array.isArray(otherOrderResult) ? otherOrderResult[0] : otherOrderResult;
const otherOrderId = otherOrder.id;
await adminRequest(`/rest/v1/orders?id=eq.${otherOrderId}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ assigned_seller_id: sellerA.id }) });
const checkoutKey = `local-checkout-${Date.now()}`;

const portServer = createServer();
await new Promise((resolve, reject) => portServer.listen(0, '127.0.0.1', resolve).once('error', reject));
const port = portServer.address().port;
await new Promise((resolve) => portServer.close(resolve));
const api = spawn(process.execPath, ['dist/main.js'], { cwd: process.cwd(), env: { ...localEnv, PORT: String(port) }, stdio: 'ignore', windowsHide: true });
try {
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (api.exitCode !== null) throw new Error('Backend failed to start; inspect local config and build output.');
    try { ready = (await fetch(`http://127.0.0.1:${port}/health/live`)).ok; } catch {}
    if (ready) break;
    await delay(250);
  }
  if (!ready) throw new Error('Backend did not become ready within 15 seconds.');

  const env = {
    ...localEnv,
    REVHUB_API_URL: `http://127.0.0.1:${port}`,
    REVHUB_TEST_CUSTOMER_TOKEN: await login('customer@demo.revhub.local'),
    REVHUB_TEST_CUSTOMER_A_TOKEN: await login('customer@demo.revhub.local'),
    REVHUB_TEST_SELLER_TOKEN: await login('sales@demo.revhub.local'),
    REVHUB_TEST_OTHER_SELLER_TOKEN: await login('seller-b@integration.invalid'),
    REVHUB_TEST_ADMIN_TOKEN: await login('admin@demo.revhub.local'),
    REVHUB_TEST_SELLER_ID: sellerA.id,
    REVHUB_TEST_OTHER_SELLER_ID: sellerB.id,
    REVHUB_TEST_ORDER_B_ID: otherOrderId,
    REVHUB_TEST_ORDER_ID: otherOrderId,
    REVHUB_TEST_VEHICLE_ID: available[1].id,
    REVHUB_TEST_VARIANT_ID: variants[0].id,
    REVHUB_TEST_CHECKOUT_KEY: checkoutKey,
  };
  const jest = runSync('npx', ['jest', '--config', 'test/jest-integration.json', '--runInBand'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  process.stdout.write(jest);
  process.stdout.write('Local API integration suite completed successfully.\n');
} finally {
  api.kill('SIGTERM');
  await delay(300);
  if (api.exitCode === null) api.kill('SIGKILL');
  const orders = await adminRequest(`/rest/v1/orders?select=id&id=eq.${otherOrderId}`).catch(() => []);
  for (const order of orders ?? []) {
    await adminRequest('/rest/v1/rpc/transition_order', { method: 'POST', body: JSON.stringify({ p_order_id: order.id, p_new_status: 'CANCELLED', p_actor_id: admin.id, p_reason: 'Local integration cleanup' }) }).catch(() => null);
  }
  for (const vehicleId of testVehicles) {
    const holds = await adminRequest(`/rest/v1/vehicle_holds?select=id&vehicle_id=eq.${vehicleId}&status=eq.ACTIVE`).catch(() => []);
    for (const hold of holds ?? []) await adminRequest('/rest/v1/rpc/release_hold', { method: 'POST', body: JSON.stringify({ p_hold_id: hold.id }) }).catch(() => null);
  }
  if (testVehicles.length) await adminRequest(`/rest/v1/individual_vehicles?id=in.(${testVehicles.join(',')})`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ deleted_at: new Date().toISOString() }) }).catch(() => null);
}

