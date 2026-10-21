import test from 'node:test';
import assert from 'node:assert/strict';
import { toApiError } from '../../src/common/errors/supabase-error.mapper.ts';

test('maps SQLSTATEs to stable codes without leaking database details', () => {
  for (const [code, expected] of [['P0002','NOT_FOUND'], ['P0001','CONFLICT'], ['22023','VALIDATION'], ['42501','FORBIDDEN'], ['08006','TEMPORARY'], ['57P01','UNAVAILABLE'], ['XX999','UNAVAILABLE']]) {
    const error = toApiError({ code, message: 'private VIN and raw SQL SELECT secret' });
    assert.equal(error.code, expected);
    assert.doesNotMatch(error.message, /private VIN|SELECT secret/);
  }
});

test('maps uniqueness and check violations to conflict or validation', () => {
  assert.equal(toApiError({ code: '23505', message: 'duplicate' }).code, 'CONFLICT');
  assert.equal(toApiError({ code: '23514', message: 'check' }).code, 'VALIDATION');
});
