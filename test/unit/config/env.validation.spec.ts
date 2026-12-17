import { validateEnvironment } from '../../../src/config/env.validation';

const validBaseEnv = {
  NODE_ENV: 'development',
  PORT: '3001',
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_ANON_KEY: 'anon-key-valid',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key-valid',
  WEB_ORIGIN: 'http://localhost:3000',
  LLM_PROVIDER: 'mock',
};

describe('env.validation', () => {
  it('accepts valid development configuration with defaults', () => {
    const parsed = validateEnvironment({ ...validBaseEnv });
    expect(parsed.PORT).toBe(3001);
    expect(parsed.LLM_PROVIDER).toBe('mock');
    expect(parsed.LLM_DAILY_REQUEST_CAP).toBe(18);
  });

  it('parses custom PORT and LLM_DAILY_REQUEST_CAP numbers', () => {
    const parsed = validateEnvironment({ ...validBaseEnv, PORT: '8080', LLM_DAILY_REQUEST_CAP: '50' });
    expect(parsed.PORT).toBe(8080);
    expect(parsed.LLM_DAILY_REQUEST_CAP).toBe(50);
  });

  it.each(['', 'not-a-url', 'ftp://example.com'])('rejects invalid SUPABASE_URL: %j', (badUrl) => {
    expect(() => validateEnvironment({ ...validBaseEnv, SUPABASE_URL: badUrl })).toThrow();
  });

  it('requires SUPABASE_SERVICE_ROLE_KEY and SUPABASE_ANON_KEY', () => {
    expect(() => validateEnvironment({ ...validBaseEnv, SUPABASE_SERVICE_ROLE_KEY: '' })).toThrow();
    expect(() => validateEnvironment({ ...validBaseEnv, SUPABASE_ANON_KEY: '' })).toThrow();
  });

  it('rejects invalid PORT out of range', () => {
    expect(() => validateEnvironment({ ...validBaseEnv, PORT: '0' })).toThrow();
    expect(() => validateEnvironment({ ...validBaseEnv, PORT: '70000' })).toThrow();
  });

  it('rejects production PAYMENT_SKIP_VERIFY=true', () => {
    expect(() =>
      validateEnvironment({
        ...validBaseEnv,
        NODE_ENV: 'production',
        WEB_ORIGIN: 'https://revhub.vn',
        PAYMENT_SKIP_VERIFY: 'true',
      }),
    ).toThrow();
  });

  it('accepts google provider when GOOGLE_AI_API_KEY is provided', () => {
    const parsed = validateEnvironment({ ...validBaseEnv, LLM_PROVIDER: 'google', GOOGLE_AI_API_KEY: 'AIzaTestKey123' });
    expect(parsed.LLM_PROVIDER).toBe('google');
  });

  it('accepts openrouter provider when OPENROUTER_BASE_URL and OPENROUTER_API_KEY are set', () => {
    const parsed = validateEnvironment({
      ...validBaseEnv,
      LLM_PROVIDER: 'openrouter',
      OPENROUTER_BASE_URL: 'https://openrouter.ai/api/v1',
      OPENROUTER_API_KEY: 'sk-or-test',
    });
    expect(parsed.OPENROUTER_BASE_URL).toBe('https://openrouter.ai/api/v1');
  });

  it('rejects non-HTTPS WEB_ORIGIN in production', () => {
    expect(() => validateEnvironment({ ...validBaseEnv, NODE_ENV: 'production', WEB_ORIGIN: 'http://revhub.vn' })).toThrow();
  });

  it('defaults CHATBOT_ENABLED=true and CHAT_MAX_MESSAGE_LENGTH=1200', () => {
    const parsed = validateEnvironment({ ...validBaseEnv });
    expect(parsed.CHATBOT_ENABLED).toBe(true);
    expect(parsed.CHAT_MAX_MESSAGE_LENGTH).toBe(1200);
  });

  it('rejects private/loopback OPENROUTER_BASE_URL in production', () => {
    expect(() =>
      validateEnvironment({
        ...validBaseEnv,
        NODE_ENV: 'production',
        WEB_ORIGIN: 'https://revhub.vn',
        LLM_PROVIDER: 'openrouter',
        OPENROUTER_BASE_URL: 'http://127.0.0.1:8080/v1',
        OPENROUTER_API_KEY: 'sk-test',
      }),
    ).toThrow();
  });
});
