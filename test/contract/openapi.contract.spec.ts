import { readFileSync } from 'node:fs';

describe('OpenAPI contract artifact', () => {
  const schema = JSON.parse(readFileSync('openapi/openapi.json', 'utf8').replace(/^\\uFEFF/, ''));
  it('documents protected routes, idempotency, stable errors and deferred behavior', () => {
    expect(schema.paths['/api/auth/me'].get.security).toBeDefined();
    expect(schema.paths['/api/catalog/models'].get.security).toBeUndefined();
    expect(schema.paths['/api/customer/orders'].post.parameters.some((p: { name: string }) => p.name === 'Idempotency-Key')).toBe(true);
    expect(schema.components.schemas.ApiError.properties.code.enum).toEqual(['VALIDATION','NOT_FOUND','FORBIDDEN','CONFLICT','UNAVAILABLE','TEMPORARY']);
    expect(schema['x-deferred-capabilities']).toContain('favorites');
  });
});

