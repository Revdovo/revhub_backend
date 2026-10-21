import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBearerToken, resolvePrincipal } from '../../../src/common/auth/auth.policy.ts';

const user = { id: 'customer-a', user_metadata: { role: 'ADMIN' } };
const profile = { id: 'customer-a', role: 'CUSTOMER' };

test('missing and malformed bearer headers fail closed', () => {
  for (const header of [undefined, '', 'Basic abc', 'Bearer', 'Bearer one two']) assert.equal(parseBearerToken(header), null);
  assert.equal(parseBearerToken('Bearer valid-token'), 'valid-token');
});

test('expired, revoked, and invalid tokens are denied', async () => {
  for (const authError of [new Error('expired'), new Error('revoked'), new Error('invalid')]) {
    const result = await resolvePrincipal('Bearer token', async () => ({ user: null, error: authError }), async () => ({ profile, error: null }));
    assert.equal(result.kind, 'unauthorized');
  }
});

test('profile role is authoritative and client metadata is ignored', async () => {
  let requestedId = '';
  const result = await resolvePrincipal('Bearer token', async () => ({ user, error: null }), async id => { requestedId = id; return { profile, error: null }; });
  assert.deepEqual(result, { kind: 'principal', principal: { userId: 'customer-a', role: 'CUSTOMER' } });
  assert.equal(requestedId, 'customer-a');
});

test('missing or deleted profile is denied and profile lookup failures fail closed', async () => {
  const missing = await resolvePrincipal('Bearer token', async () => ({ user, error: null }), async () => ({ profile: null, error: null }));
  const deleted = await resolvePrincipal('Bearer token', async () => ({ user, error: null }), async () => ({ profile: null, error: null }));
  const unavailable = await resolvePrincipal('Bearer token', async () => ({ user, error: null }), async () => ({ profile: null, error: new Error('database details') }));
  assert.equal(missing.kind, 'unauthorized');
  assert.equal(deleted.kind, 'unauthorized');
  assert.equal(unavailable.kind, 'unavailable');
});
