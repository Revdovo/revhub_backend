import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient } from '@supabase/supabase-js';
import { SupabaseService } from './supabase.service';
import { SUPABASE_AUTH_CLIENT_FACTORY, SUPABASE_CLIENT } from './supabase.token';

@Global()
@Module({
  providers: [{
    provide: SUPABASE_CLIENT,
    inject: [ConfigService],
    useFactory: (config: ConfigService) => {
      return createClient(config.getOrThrow<string>('SUPABASE_URL'), config.getOrThrow<string>('SUPABASE_SERVICE_ROLE_KEY'), { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } });
    },
  }, {
    provide: SUPABASE_AUTH_CLIENT_FACTORY,
    inject: [ConfigService],
    useFactory: (config: ConfigService) => () => {
      return createClient(config.getOrThrow<string>('SUPABASE_URL'), config.getOrThrow<string>('SUPABASE_ANON_KEY'), { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } });
    },
  }, SupabaseService],
  exports: [SupabaseService, SUPABASE_AUTH_CLIENT_FACTORY],
})
export class SupabaseModule {}
