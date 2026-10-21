import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEnvironment } from '../../src/config/env.validation.ts';
const local = { PORT: '3001', SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'b', WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'development' };
test('development cannot point at a remote Supabase project', () => assert.throws(() => validateEnvironment({ ...local, SUPABASE_URL: 'https://prod.supabase.co' }), /local host/));
