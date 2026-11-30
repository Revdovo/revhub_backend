export type NodeEnvironment = 'development' | 'test' | 'production';

export interface RuntimeEnvironment {
  PORT: number;
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  WEB_ORIGIN: string;
  NODE_ENV: NodeEnvironment;
  CHATBOT_ENABLED: boolean;
  LLM_PROVIDER: 'mock' | 'google' | 'openrouter';
  LLM_DEFAULT_MODEL: string;
  GOOGLE_AI_BASE_URL: string;
  GOOGLE_AI_API_KEY: string;
  OPENROUTER_BASE_URL: string;
  OPENROUTER_API_KEY: string;
  LLM_DAILY_REQUEST_CAP: number;
  CHAT_MAX_MESSAGE_LENGTH: number;
  CHAT_DB_ROLE_JWT: string;
  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
  PAYMENT_SKIP_VERIFY: boolean;
}

const required = [
  'PORT',
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'WEB_ORIGIN',
  'NODE_ENV',
] as const;
const DEFAULT_GOOGLE_AI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

function isLocalHost(hostname: string): boolean {
  return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname.toLowerCase());
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const mappedV4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(host);
  if (mappedV4) return isPrivateOrLocalHost(mappedV4[1]);
  if (isLocalHost(host) || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  const octets = host.split('.').map(Number);
  if (octets.length === 4 && octets.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) {
    const [a, b] = octets;
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  return host === '::' || host === '::1' || host.startsWith('fc') || host.startsWith('fd') || /^fe[89ab]/.test(host);
}

function parseUrl(name: string, raw: unknown, errors: string[]): URL | undefined {
  if (typeof raw !== 'string' || raw.length === 0) return undefined;
  try {
    return new URL(raw);
  } catch {
    errors.push(name);
    return undefined;
  }
}

export function validateEnvironment(input: Record<string, unknown>): RuntimeEnvironment {
  const errors: string[] = required.filter((key) => {
    const value = input[key];
    return typeof value !== 'string' || value.trim().length === 0;
  });

  const mode = input.NODE_ENV;
  if (typeof mode === 'string' && !['development', 'test', 'production'].includes(mode)) {
    errors.push('NODE_ENV');
  }
  if (input.CHATBOT_ENABLED !== undefined && !['true', 'false'].includes(String(input.CHATBOT_ENABLED).toLowerCase())) errors.push('CHATBOT_ENABLED');
  if (input.LLM_PROVIDER !== undefined && !['mock', 'google', 'openrouter'].includes(String(input.LLM_PROVIDER))) errors.push('LLM_PROVIDER');
  if (input.PAYMENT_SKIP_VERIFY !== undefined && !['true', 'false'].includes(String(input.PAYMENT_SKIP_VERIFY).toLowerCase())) errors.push('PAYMENT_SKIP_VERIFY');
  const stripeSecretConfigured = typeof input.STRIPE_SECRET_KEY === 'string' && Boolean(input.STRIPE_SECRET_KEY.trim()) && !/replace[-_ ]?me|placeholder|example/i.test(input.STRIPE_SECRET_KEY);
  const stripeWebhookConfigured = typeof input.STRIPE_WEBHOOK_SECRET === 'string' && Boolean(input.STRIPE_WEBHOOK_SECRET.trim()) && !/replace[-_ ]?me|placeholder|example/i.test(input.STRIPE_WEBHOOK_SECRET);
  if (stripeSecretConfigured !== stripeWebhookConfigured) errors.push('STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET must be configured together');

  const portText = input.PORT;
  const port = typeof portText === 'string' && /^\d+$/.test(portText) ? Number(portText) : NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push('PORT');

  const supabaseUrl = parseUrl('SUPABASE_URL', input.SUPABASE_URL, errors);
  const webOrigin = parseUrl('WEB_ORIGIN', input.WEB_ORIGIN, errors);
  if (supabaseUrl && supabaseUrl.protocol !== 'https:') errors.push('SUPABASE_URL must use HTTPS');
  if (supabaseUrl && isLocalHost(supabaseUrl.hostname)) errors.push('SUPABASE_URL must use a non-local host');
  if (webOrigin && (!['http:', 'https:'].includes(webOrigin.protocol) || webOrigin.pathname !== '/' || webOrigin.search || webOrigin.hash)) errors.push('WEB_ORIGIN');

  for (const variable of ['GOOGLE_AI_BASE_URL', 'OPENROUTER_BASE_URL'] as const) {
    const raw = input[variable];
    if (typeof raw === 'string' && raw.trim()) {
      if (!/^https:\/\//i.test(raw.trim())) errors.push(`${variable} must start with https://`);
      const endpoint = parseUrl(variable, raw.trim(), errors);
      if (endpoint && (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || isPrivateOrLocalHost(endpoint.hostname))) errors.push(`${variable} must be an HTTPS provider base URL`);
    }
  }
  if (input.CHAT_MAX_MESSAGE_LENGTH !== undefined && (!/^\d+$/.test(String(input.CHAT_MAX_MESSAGE_LENGTH)) || Number(input.CHAT_MAX_MESSAGE_LENGTH) < 1 || Number(input.CHAT_MAX_MESSAGE_LENGTH) > 1200)) errors.push('CHAT_MAX_MESSAGE_LENGTH');
  if (input.LLM_DAILY_REQUEST_CAP !== undefined && (!/^\d+$/.test(String(input.LLM_DAILY_REQUEST_CAP)) || Number(input.LLM_DAILY_REQUEST_CAP) < 1 || Number(input.LLM_DAILY_REQUEST_CAP) > 10000)) errors.push('LLM_DAILY_REQUEST_CAP');

  if (mode === 'production') {
    if (String(input.PAYMENT_SKIP_VERIFY ?? 'false').toLowerCase() === 'true') errors.push('PAYMENT_SKIP_VERIFY must be false in production');
    for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'] as const) {
      const value = input[key];
      if (typeof value !== 'string' || !value.trim() || /replace[-_ ]?me|placeholder|example/i.test(value)) errors.push(`${key} must be configured for production`);
    }
    if (webOrigin && (webOrigin.protocol !== 'https:' || isLocalHost(webOrigin.hostname))) errors.push('WEB_ORIGIN must use HTTPS and a non-local host');
    for (const key of ['SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'] as const) {
      const value = input[key];
      if (typeof value === 'string' && /placeholder|change[-_ ]?me|example/i.test(value)) errors.push(`${key} must be configured for production`);
    }
  }

  if (errors.length) {
    throw new Error(`Invalid environment configuration: ${[...new Set(errors)].join(', ')}`);
  }

  const normalizeProviderBaseUrl = (value: unknown) => {
    if (typeof value !== 'string' || !value.trim()) return '';
    return new URL(value.trim()).toString().replace(/\/+$/, '');
  };

  return {
    PORT: port,
    SUPABASE_URL: supabaseUrl!.toString().replace(/\/$/, ''),
    SUPABASE_ANON_KEY: input.SUPABASE_ANON_KEY as string,
    SUPABASE_SERVICE_ROLE_KEY: input.SUPABASE_SERVICE_ROLE_KEY as string,
    WEB_ORIGIN: webOrigin!.origin,
    NODE_ENV: mode as NodeEnvironment,
    CHATBOT_ENABLED: String(input.CHATBOT_ENABLED ?? 'true').toLowerCase() === 'true',
    LLM_PROVIDER: (['mock', 'google', 'openrouter'].includes(String(input.LLM_PROVIDER)) ? input.LLM_PROVIDER : 'mock') as RuntimeEnvironment['LLM_PROVIDER'],
    LLM_DEFAULT_MODEL: typeof input.LLM_DEFAULT_MODEL === 'string' ? input.LLM_DEFAULT_MODEL.trim() : '',
    GOOGLE_AI_BASE_URL: normalizeProviderBaseUrl(input.GOOGLE_AI_BASE_URL) || DEFAULT_GOOGLE_AI_BASE_URL,
    GOOGLE_AI_API_KEY: typeof input.GOOGLE_AI_API_KEY === 'string' ? input.GOOGLE_AI_API_KEY.trim() : '',
    OPENROUTER_BASE_URL: normalizeProviderBaseUrl(input.OPENROUTER_BASE_URL),
    OPENROUTER_API_KEY: typeof input.OPENROUTER_API_KEY === 'string' ? input.OPENROUTER_API_KEY.trim() : '',
    LLM_DAILY_REQUEST_CAP: Number.isInteger(Number(input.LLM_DAILY_REQUEST_CAP)) && Number(input.LLM_DAILY_REQUEST_CAP) > 0 ? Number(input.LLM_DAILY_REQUEST_CAP) : 18,
    CHAT_MAX_MESSAGE_LENGTH: Number.isInteger(Number(input.CHAT_MAX_MESSAGE_LENGTH)) && Number(input.CHAT_MAX_MESSAGE_LENGTH) > 0 ? Number(input.CHAT_MAX_MESSAGE_LENGTH) : 1200,
    CHAT_DB_ROLE_JWT: typeof input.CHAT_DB_ROLE_JWT === 'string' ? input.CHAT_DB_ROLE_JWT.trim() : '',
    STRIPE_SECRET_KEY: typeof input.STRIPE_SECRET_KEY === 'string' ? input.STRIPE_SECRET_KEY.trim() : '',
    STRIPE_WEBHOOK_SECRET: typeof input.STRIPE_WEBHOOK_SECRET === 'string' ? input.STRIPE_WEBHOOK_SECRET.trim() : '',
    PAYMENT_SKIP_VERIFY: String(input.PAYMENT_SKIP_VERIFY ?? 'false').toLowerCase() === 'true',
  };
}

