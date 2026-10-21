import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEnvironment } from '../../src/config/env.validation.ts';

test('valid local config is normalized', () => {
  assert.deepEqual(validateEnvironment({ PORT: '3001', SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_ANON_KEY: 'local-anon-placeholder', SUPABASE_SERVICE_ROLE_KEY: 'local-service-placeholder', WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'development' }), { PORT: 3001, SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_ANON_KEY: 'local-anon-placeholder', SUPABASE_SERVICE_ROLE_KEY: 'local-service-placeholder', WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'development' });
});

test('missing settings are named but secret values are never echoed', () => {
  assert.throws(() => validateEnvironment({ SUPABASE_SERVICE_ROLE_KEY: 'do-not-print-this' }), error => {
    assert.match(error.message, /PORT.*SUPABASE_URL.*WEB_ORIGIN.*NODE_ENV/);
    assert.doesNotMatch(error.message, /do-not-print-this/);
    return true;
  });
});

test('malformed ports, URLs, and modes are rejected', () => {
  const base = { PORT: '3001', SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'b', WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'development' };
  assert.throws(() => validateEnvironment({ ...base, PORT: '70000' }), /PORT/);
  assert.throws(() => validateEnvironment({ ...base, SUPABASE_URL: 'bad' }), /SUPABASE_URL/);
  assert.throws(() => validateEnvironment({ ...base, NODE_ENV: 'staging' }), /NODE_ENV/);
});

test('production config requires HTTPS', () => {
  const base = { PORT: '3001', SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'b', WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'production' };
  assert.throws(() => validateEnvironment(base), /HTTPS/);
  assert.doesNotThrow(() => validateEnvironment({ ...base, SUPABASE_URL: 'https://project.supabase.co', WEB_ORIGIN: 'https://revhub.example' }));
});
