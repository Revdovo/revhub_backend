import { toApiError } from '../../../src/common/errors/supabase-error.mapper';

describe('Supabase Error Mapper (toApiError)', () => {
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
    ['55P03', 503, 'TEMPORARY'],
    ['57P01', 503, 'UNAVAILABLE'],
    ['53300', 503, 'UNAVAILABLE'],
  ])('maps SQLSTATE %s to HTTP %i (%s)', (code, statusCode, apiCode) => {
    // Arrange & Act
    const result = toApiError({ name: 'PostgrestError', message: 'db error', code });

    // Assert
    expect(result.statusCode).toBe(statusCode);
    expect(result.code).toBe(apiCode);
  });

  it('defaults unknown or null errors to 503 UNAVAILABLE', () => {
    // Arrange & Act & Assert
    expect(toApiError(null)).toMatchObject({ statusCode: 503, code: 'UNAVAILABLE' });
    expect(toApiError(undefined)).toMatchObject({ statusCode: 503, code: 'UNAVAILABLE' });
    expect(toApiError({ name: 'Error', message: 'unknown', code: '99999' })).toMatchObject({ statusCode: 503, code: 'UNAVAILABLE' });
  });
});
