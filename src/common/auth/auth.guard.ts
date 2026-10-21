import { CanActivate, ExecutionContext, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { Reflector } from '@nestjs/core';
import { SupabaseService } from '../supabase/supabase.service';
import { resolvePrincipal, type RequestPrincipal } from './auth.policy';
import { IS_PUBLIC_KEY } from './public.decorator';

export type AuthenticatedRequest = Request & { user?: RequestPrincipal };

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly supabase: SupabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const result = await resolvePrincipal(
      request.headers.authorization,
      async (token) => {
        const { data, error } = await this.supabase.client.auth.getUser(token);
        return { user: data.user ? { id: data.user.id } : null, error };
      },
      async (userId) => {
        const { data, error } = await this.supabase.client.from('user_profiles').select('role').eq('id', userId).is('deleted_at', null).maybeSingle();
        return { profile: data, error };
      },
    );
    if (result.kind === 'unavailable') throw new ServiceUnavailableException('Authentication profile unavailable');
    if (result.kind !== 'principal') throw new UnauthorizedException('Authentication required');
    request.user = result.principal;
    return true;
  }
}


