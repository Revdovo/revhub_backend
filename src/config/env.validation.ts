export type NodeEnvironment = 'development' | 'test' | 'production';

export interface RuntimeEnvironment {
  PORT: number;
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  WEB_ORIGIN: string;
  NODE_ENV: NodeEnvironment;
}

const required = [
  'PORT',
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'WEB_ORIGIN',
  'NODE_ENV',
] as const;

function isLocalHost(hostname: string): boolean {
  return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname.toLowerCase());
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

  const portText = input.PORT;
  const port = typeof portText === 'string' && /^\d+$/.test(portText) ? Number(portText) : NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push('PORT');

  const supabaseUrl = parseUrl('SUPABASE_URL', input.SUPABASE_URL, errors);
  const webOrigin = parseUrl('WEB_ORIGIN', input.WEB_ORIGIN, errors);
  if (supabaseUrl && !['http:', 'https:'].includes(supabaseUrl.protocol)) errors.push('SUPABASE_URL');
  if (webOrigin && (!['http:', 'https:'].includes(webOrigin.protocol) || webOrigin.pathname !== '/' || webOrigin.search || webOrigin.hash)) errors.push('WEB_ORIGIN');

  if (mode !== 'production' && supabaseUrl && !isLocalHost(supabaseUrl.hostname)) errors.push('SUPABASE_URL must use a local host outside production');

  if (mode === 'production') {
    if (supabaseUrl && (supabaseUrl.protocol !== 'https:' || isLocalHost(supabaseUrl.hostname))) errors.push('SUPABASE_URL must use HTTPS and a non-local host');
    if (webOrigin && (webOrigin.protocol !== 'https:' || isLocalHost(webOrigin.hostname))) errors.push('WEB_ORIGIN must use HTTPS and a non-local host');
    for (const key of ['SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'] as const) {
      const value = input[key];
      if (typeof value === 'string' && /placeholder|change[-_ ]?me|example/i.test(value)) errors.push(`${key} must be configured for production`);
    }
  }

  if (errors.length) {
    throw new Error(`Invalid environment configuration: ${[...new Set(errors)].join(', ')}`);
  }

  return {
    PORT: port,
    SUPABASE_URL: supabaseUrl!.toString().replace(/\/$/, ''),
    SUPABASE_ANON_KEY: input.SUPABASE_ANON_KEY as string,
    SUPABASE_SERVICE_ROLE_KEY: input.SUPABASE_SERVICE_ROLE_KEY as string,
    WEB_ORIGIN: webOrigin!.origin,
    NODE_ENV: mode as NodeEnvironment,
  };
}


