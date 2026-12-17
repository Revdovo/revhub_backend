import { toApiError } from '../../../src/common/errors/supabase-error.mapper';
import type { SafeError } from '../../../src/common/errors/api-error';

const makeErr = (code: string): SafeError => Object.assign(new Error('db error'), { code });

describe('supabase-error.mapper', () => {
  it.each([
    ['P0002', 404, 'NOT_FOUND'],
    ['02000', 404, 'NOT_FOUND'],
    ['42501', 403, 'FORBIDDEN'],
    ['28000', 403, 'FORBIDDEN'],
    ['22023', 400, 'VALIDATION'],
    ['22P02', 400, 'VALIDATION'],
    ['23514', 400, 'VALIDATION'],
    ['P0001', 409, 'CONFLICT'],
    ['23505', 409, 'CONFLICT'],
    ['23503', 409, 'CONFLICT'],
    ['08006', 503, 'TEMPORARY'],
    ['40001', 503, 'TEMPORARY'],
    ['40P01', 503, 'TEMPORARY'],
    ['53300', 503, 'UNAVAILABLE'],
  ])('maps SQLSTATE %s -> status=%i code=%s', (code, statusCode, apiCode) => {
    const mapped = toApiError(makeErr(code));
    expect(mapped.statusCode).toBe(statusCode);
    expect(mapped.code).toBe(apiCode);
  });

  it('falls back to UNAVAILABLE for null/undefined or unknown SQLSTATE', () => {
    expect(toApiError(null).code).toBe('UNAVAILABLE');
    expect(toApiError(undefined).code).toBe('UNAVAILABLE');
    expect(toApiError(makeErr('99999')).statusCode).toBe(503);
  });
});
