import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEnvironment } from '../../src/config/env.validation.ts';

test('accepts hosted Supabase in development and normalizes settings', () => {
  const config = { PORT: '3001', SUPABASE_URL: 'https://project.supabase.co/', SUPABASE_ANON_KEY: 'anon-key', SUPABASE_SERVICE_ROLE_KEY: 'service-key', WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'development' };
  assert.deepEqual(validateEnvironment(config), {
    ...config,
    PORT: 3001,
    SUPABASE_URL: 'https://project.supabase.co',
    CHATBOT_ENABLED: true,
    LLM_PROVIDER: 'mock',
    LLM_DEFAULT_MODEL: '',
    GOOGLE_AI_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta',
    GOOGLE_AI_API_KEY: '',
    OPENROUTER_BASE_URL: '',
    OPENROUTER_API_KEY: '',
    LLM_DAILY_REQUEST_CAP: 18,
    CHAT_MAX_MESSAGE_LENGTH: 1200,
    CHAT_DB_ROLE_JWT: '',
  });
});

test('missing settings are named but secret values are never echoed', () => {
  assert.throws(() => validateEnvironment({ SUPABASE_SERVICE_ROLE_KEY: 'do-not-print-this' }), error => {
    assert.match(error.message, /PORT.*SUPABASE_URL.*WEB_ORIGIN.*NODE_ENV/);
    assert.doesNotMatch(error.message, /do-not-print-this/);
    return true;
  });
});

test('malformed ports, URLs, and modes are rejected', () => {
  const base = { PORT: '3001', SUPABASE_URL: 'https://project.supabase.co', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'b', WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'development' };
  assert.throws(() => validateEnvironment({ ...base, PORT: '70000' }), /PORT/);
  assert.throws(() => validateEnvironment({ ...base, SUPABASE_URL: 'bad' }), /SUPABASE_URL/);
  assert.throws(() => validateEnvironment({ ...base, SUPABASE_URL: 'http://project.supabase.co' }), /HTTPS/);
  assert.throws(() => validateEnvironment({ ...base, SUPABASE_URL: 'http://127.0.0.1:54321' }), /HTTPS|non-local/);
  assert.throws(() => validateEnvironment({ ...base, NODE_ENV: 'staging' }), /NODE_ENV/);
});

test('production config requires HTTPS', () => {
  const base = { PORT: '3001', SUPABASE_URL: 'https://project.supabase.co', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'b', WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'production' };
  assert.throws(() => validateEnvironment(base), /HTTPS/);
  assert.doesNotThrow(() => validateEnvironment({ ...base, SUPABASE_URL: 'https://project.supabase.co', WEB_ORIGIN: 'https://revhub.example' }));
});
