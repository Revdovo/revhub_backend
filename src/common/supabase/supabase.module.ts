import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient } from '@supabase/supabase-js';
import { SupabaseService } from './supabase.service';
import { SUPABASE_CLIENT } from './supabase.token';

@Global()
@Module({
  providers: [{
    provide: SUPABASE_CLIENT,
    inject: [ConfigService],
    useFactory: (config: ConfigService) => {
      const url = new URL(config.getOrThrow<string>('SUPABASE_URL'));
      if (config.get('NODE_ENV') !== 'production' && !['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname)) {
        throw new Error('SUPABASE_URL must be local outside production');
      }
      return createClient(url.origin, config.getOrThrow<string>('SUPABASE_SERVICE_ROLE_KEY'), { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } });
    },
  }, SupabaseService],
  exports: [SupabaseService],
})
export class SupabaseModule {}
