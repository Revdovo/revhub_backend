import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';

@Injectable()
export class SupabaseProvider {
  readonly client: SupabaseClient;
  constructor(config: ConfigService) {
    const url = new URL(config.getOrThrow<string>('SUPABASE_URL'));
    if (config.get('NODE_ENV') !== 'production' && !['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname)) {
      throw new Error('SUPABASE_URL must be local outside production');
    }
    this.client = createClient(url.origin, config.getOrThrow<string>('SUPABASE_SERVICE_ROLE_KEY'), {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
  }
}
