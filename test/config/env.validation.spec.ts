import { validateEnvironment } from '../../src/config/env.validation';

describe('validateEnvironment', () => {
  const valid = {
    PORT: '3001',
    SUPABASE_URL: 'http://127.0.0.1:54321',
    SUPABASE_ANON_KEY: 'local-anon-placeholder',
    SUPABASE_SERVICE_ROLE_KEY: 'local-service-placeholder',
    WEB_ORIGIN: 'http://localhost:3000',
    NODE_ENV: 'development',
  };

  it('returns normalized runtime settings for a valid local environment', () => {
    expect(validateEnvironment(valid)).toEqual({ ...valid, PORT: 3001 });
  });

  it('reports missing variable names without echoing provided secrets', () => {
    expect(() => validateEnvironment({ SUPABASE_SERVICE_ROLE_KEY: 'do-not-print-this' }))
      .toThrow(/PORT.*SUPABASE_URL.*WEB_ORIGIN.*NODE_ENV/);
    try {
      validateEnvironment({ SUPABASE_SERVICE_ROLE_KEY: 'do-not-print-this' });
    } catch (error) {
      expect((error as Error).message).not.toContain('do-not-print-this');
    }
  });

  it('rejects malformed URLs, ports, and environment modes', () => {
    expect(() => validateEnvironment({ ...valid, PORT: '70000' })).toThrow(/PORT/);
    expect(() => validateEnvironment({ ...valid, SUPABASE_URL: 'not-a-url' })).toThrow(/SUPABASE_URL/);
    expect(() => validateEnvironment({ ...valid, NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
  });

  it('requires HTTPS for non-local production Supabase and web origins', () => {
    expect(() => validateEnvironment({ ...valid, NODE_ENV: 'production' })).toThrow(/HTTPS/);
    expect(() => validateEnvironment({
      ...valid,
      NODE_ENV: 'production',
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_ANON_KEY: 'anon-production-test-key',
      SUPABASE_SERVICE_ROLE_KEY: 'service-production-test-key',
      WEB_ORIGIN: 'https://revhub.example',
    })).not.toThrow();
  });
});



