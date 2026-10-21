import { toApiError } from '../../../src/common/errors/supabase-error.mapper';

describe('toApiError', () => {
  it.each([
    ['P0002', 404, 'NOT_FOUND'], ['P0001', 409, 'CONFLICT'], ['22023', 400, 'VALIDATION'], ['42501', 403, 'FORBIDDEN'], ['08006', 503, 'TEMPORARY'], ['57P01', 503, 'UNAVAILABLE'], ['XX999', 503, 'UNAVAILABLE'],
  ])('maps SQLSTATE %s without raw database details', (sqlState, status, code) => {
    const result = toApiError(Object.assign(new Error('customer 555-1234 SELECT secret'), { code: sqlState }));
    expect(result.statusCode).toBe(status);
    expect(result.code).toBe(code);
    expect(result.message).not.toMatch(/555-1234|SELECT secret/);
  });
});


