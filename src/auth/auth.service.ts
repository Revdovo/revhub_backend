import { Injectable, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../common/supabase/supabase.service';
import type { RequestPrincipal } from '../common/auth/auth.policy';

@Injectable()
export class AuthService {
  constructor(private readonly supabase: SupabaseService) {}
  async me(principal: RequestPrincipal) {
    const { data, error } = await this.supabase.client.from('user_profiles').select('id,role,full_name,phone,department').eq('id', principal.userId).is('deleted_at', null).maybeSingle();
    if (error) throw error;
    if (!data) throw new NotFoundException('Profile not found');
    return data;
  }
}
