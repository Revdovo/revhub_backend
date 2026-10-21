import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccessRole } from '../../../src/common/auth/roles.policy.ts';

test('role checks use only the profile principal role', () => {
  assert.equal(canAccessRole('SELLER', ['SELLER', 'ADMIN']), true);
  assert.equal(canAccessRole('CUSTOMER', ['SELLER', 'ADMIN']), false);
  assert.equal(canAccessRole(undefined, ['ADMIN']), false);
});
