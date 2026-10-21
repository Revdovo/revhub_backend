import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { SupabaseService } from '../common/supabase/supabase.service';

@Injectable()
export class HealthService {
  constructor(private readonly supabase: SupabaseService) {}
  async readiness(): Promise<{ status: 'ok' }> {
    const { error } = await this.supabase.client.from('system_configs').select('key').limit(1);
    if (error) throw new ServiceUnavailableException('Dependency unavailable');
    return { status: 'ok' };
  }
}
