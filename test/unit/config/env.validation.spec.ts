import { validateEnvironment } from '../../../src/config/env.validation';

describe('Environment Validation (validateEnvironment)', () => {
  const validDevEnv = (): Record<string, unknown> => ({
    PORT: '3001',
    SUPABASE_URL: 'https://demo-project.supabase.co',
    SUPABASE_ANON_KEY: 'anon-valid-key',
    SUPABASE_SERVICE_ROLE_KEY: 'service-valid-key',
    WEB_ORIGIN: 'http://localhost:3000',
    NODE_ENV: 'development',
  });

  it('returns normalized defaults for valid development configuration', () => {
    // Arrange
    const env = validDevEnv();

    // Act
    const result = validateEnvironment(env);

    // Assert
    expect(result.PORT).toBe(3001);
    expect(result.SUPABASE_URL).toBe('https://demo-project.supabase.co');
    expect(result.WEB_ORIGIN).toBe('http://localhost:3000');
    expect(result.CHATBOT_ENABLED).toBe(true);
    expect(result.LLM_PROVIDER).toBe('mock');
    expect(result.LLM_DAILY_REQUEST_CAP).toBe(18);
    expect(result.CHAT_MAX_MESSAGE_LENGTH).toBe(1200);
    expect(result.PAYMENT_SKIP_VERIFY).toBe(false);
  });

  it('accepts valid production configuration with Stripe and HTTPS origin', () => {
    // Arrange
    const env = {
      ...validDevEnv(),
      NODE_ENV: 'production',
      WEB_ORIGIN: 'https://revhub.example.com',
      STRIPE_SECRET_KEY: 'sk_live_revhub_real',
      STRIPE_WEBHOOK_SECRET: 'whsec_revhub_real',
      LLM_PROVIDER: 'openrouter',
      OPENROUTER_BASE_URL: 'https://openrouter.ai/api/v1/',
      OPENROUTER_API_KEY: 'sk-or-v1-test',
      LLM_DAILY_REQUEST_CAP: '200',
      CHAT_MAX_MESSAGE_LENGTH: '800',
    };

    // Act
    const result = validateEnvironment(env);

    // Assert
    expect(result.NODE_ENV).toBe('production');
    expect(result.OPENROUTER_BASE_URL).toBe('https://openrouter.ai/api/v1');
    expect(result.LLM_DAILY_REQUEST_CAP).toBe(200);
    expect(result.CHAT_MAX_MESSAGE_LENGTH).toBe(800);
  });

  it('rejects missing required variables and invalid PORT/NODE_ENV', () => {
    // Arrange
    const env = {
      PORT: '70000',
      NODE_ENV: 'staging',
    };

    // Act & Assert
    expect(() => validateEnvironment(env)).toThrow(/Invalid environment configuration/);
  });

  it('rejects non-HTTPS or localhost SUPABASE_URL and malformed WEB_ORIGIN', () => {
    // Arrange
    const env = {
      ...validDevEnv(),
      SUPABASE_URL: 'http://localhost:54321',
      WEB_ORIGIN: 'http://localhost:3000/subpath',
    };

    // Act & Assert
    expect(() => validateEnvironment(env)).toThrow(/SUPABASE_URL must use HTTPS/);
    expect(() => validateEnvironment(env)).toThrow(/SUPABASE_URL must use a non-local host/);
    expect(() => validateEnvironment(env)).toThrow(/WEB_ORIGIN/);
  });

  it('rejects private/local SSRF provider URLs and invalid boolean/numeric caps', () => {
    // Arrange
    const env = {
      ...validDevEnv(),
      OPENROUTER_BASE_URL: 'https://192.168.1.10/v1',
      GOOGLE_AI_BASE_URL: 'http://127.0.0.1/v1',
      CHATBOT_ENABLED: 'maybe',
      LLM_PROVIDER: 'unknown',
      PAYMENT_SKIP_VERIFY: 'yes',
      CHAT_MAX_MESSAGE_LENGTH: '5000',
      LLM_DAILY_REQUEST_CAP: '0',
    };

    // Act & Assert
    expect(() => validateEnvironment(env)).toThrow(/OPENROUTER_BASE_URL must be an HTTPS provider base URL/);
    expect(() => validateEnvironment(env)).toThrow(/GOOGLE_AI_BASE_URL must start with https:\/\//);
    expect(() => validateEnvironment(env)).toThrow(/CHATBOT_ENABLED/);
  });

  it('enforces Stripe pair requirement and strict production guards', () => {
    // Arrange: partial Stripe config in dev
    const partialStripe = { ...validDevEnv(), STRIPE_SECRET_KEY: 'sk_test_123' };
    expect(() => validateEnvironment(partialStripe)).toThrow(/must be configured together/);

    // Arrange: production with skip verify, localhost origin, and placeholder keys
    const badProd = {
      ...validDevEnv(),
      NODE_ENV: 'production',
      PAYMENT_SKIP_VERIFY: 'true',
      SUPABASE_ANON_KEY: 'placeholder-anon',
      SUPABASE_SERVICE_ROLE_KEY: 'change-me-service',
    };

    // Act & Assert
    expect(() => validateEnvironment(badProd)).toThrow(/PAYMENT_SKIP_VERIFY must be false in production/);
    expect(() => validateEnvironment(badProd)).toThrow(/WEB_ORIGIN must use HTTPS and a non-local host/);
    expect(() => validateEnvironment(badProd)).toThrow(/STRIPE_SECRET_KEY must be configured for production/);
  });
});
