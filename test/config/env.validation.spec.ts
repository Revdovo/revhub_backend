import { validateEnvironment } from '../../src/config/env.validation';

describe('validateEnvironment', () => {
  const valid = {
    PORT: '3001',
    SUPABASE_URL: 'https://project.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    WEB_ORIGIN: 'http://localhost:3000',
    NODE_ENV: 'development',
  };

  it('accepts a hosted Supabase project in development', () => {
    expect(validateEnvironment(valid)).toEqual({ ...valid, PORT: 3001, CHATBOT_ENABLED: true, LLM_PROVIDER: 'mock', LLM_DEFAULT_MODEL: '', GOOGLE_AI_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta', GOOGLE_AI_API_KEY: '', OPENROUTER_BASE_URL: '', OPENROUTER_API_KEY: '', LLM_DAILY_REQUEST_CAP: 18, CHAT_MAX_MESSAGE_LENGTH: 1200, CHAT_DB_ROLE_JWT: '', PAYMENT_SKIP_VERIFY: false, STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '' });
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

  it('requires HTTPS for Supabase in every environment and web origins in production', () => {
    expect(() => validateEnvironment({ ...valid, NODE_ENV: 'production' })).toThrow(/HTTPS/);
    expect(() => validateEnvironment({
      ...valid,
      NODE_ENV: 'production',
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_ANON_KEY: 'anon-production-test-key',
      SUPABASE_SERVICE_ROLE_KEY: 'service-production-test-key',
      WEB_ORIGIN: 'https://revhub.example',
      STRIPE_SECRET_KEY: 'sk_test_configuration-only',
      STRIPE_WEBHOOK_SECRET: 'whsec_configuration-only',
    })).not.toThrow();
  });

  it('rejects local Supabase URLs in every environment', () => {
    expect(() => validateEnvironment({ ...valid, SUPABASE_URL: 'http://127.0.0.1:54321' }))
      .toThrow(/HTTPS|non-local/);
  });

  it('rejects private provider endpoints and invalid chatbot limits', () => {
    expect(() => validateEnvironment({ ...valid, GOOGLE_AI_BASE_URL: 'http://provider.example/v1' })).toThrow(/GOOGLE_AI_BASE_URL/);
    expect(() => validateEnvironment({ ...valid, OPENROUTER_BASE_URL: 'https://10.0.0.4/api/v1' })).toThrow(/OPENROUTER_BASE_URL/);
    expect(() => validateEnvironment({ ...valid, CHAT_MAX_MESSAGE_LENGTH: '50000' })).toThrow(/CHAT_MAX_MESSAGE_LENGTH/);
    expect(() => validateEnvironment({ ...valid, LLM_PROVIDER: 'other' })).toThrow(/LLM_PROVIDER/);
  });
});


