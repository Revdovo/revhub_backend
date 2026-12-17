import { Inject, Injectable, NotFoundException, UnauthorizedException, BadRequestException, Logger, HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SupabaseService } from '../common/supabase/supabase.service';
import { SUPABASE_AUTH_CLIENT_FACTORY } from '../common/supabase/supabase.token';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import type { SignInDto, SignUpDto } from './auth.dto';

function isRecoveryJwt(authorization?: string): boolean {
  const token = authorization?.match(/^Bearer\s+([^\s]+)$/i)?.[1];
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      amr?: Array<{ method?: string }>;
      type?: string;
    };
    if (Array.isArray(payload.amr) && payload.amr.some((entry) => entry?.method === 'recovery')) return true;
    if (payload.type === 'recovery') return true;
  } catch {
    return false;
  }
  return false;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly rateBuckets = new Map<string, number[]>();
  constructor(
    private readonly supabase: SupabaseService,
    @Inject(SUPABASE_AUTH_CLIENT_FACTORY) private readonly createAuthClient: () => SupabaseClient,
    private readonly config?: ConfigService,
  ) {}

  private enforceAuthRateLimit(bucketKey: string, limit: number, windowMs = 60_000): void {
    const now = Date.now();
    if (this.rateBuckets.size >= 2000) {
      for (const [key, timestamps] of this.rateBuckets) {
        const active = timestamps.filter((ts) => now - ts < windowMs);
        if (active.length === 0) this.rateBuckets.delete(key);
        else this.rateBuckets.set(key, active);
      }
      while (this.rateBuckets.size >= 2000) {
        const oldestKey = this.rateBuckets.keys().next().value;
        if (!oldestKey) break;
        this.rateBuckets.delete(oldestKey);
      }
    }
    const recent = (this.rateBuckets.get(bucketKey) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= limit) {
      throw new HttpException('Too many authentication attempts. Please try again later.', HttpStatus.TOO_MANY_REQUESTS);
    }
    recent.push(now);
    this.rateBuckets.set(bucketKey, recent);
  }

  private async revokeOtherSessions(authorization?: string): Promise<void> {
    const token = authorization?.match(/^Bearer\s+([^\s]+)$/i)?.[1];
    if (!token) return;
    try {
      const adminAuth = this.supabase.client.auth.admin as unknown as {
        signOut?: (jwt: string, scope?: 'global' | 'local' | 'others') => Promise<{ error: unknown }>;
      };
      if (typeof adminAuth?.signOut === 'function') {
        const { error } = await adminAuth.signOut(token, 'others');
        if (error) this.logger.warn('Could not revoke other active sessions after credential change');
      }
    } catch {
      this.logger.warn('Could not revoke other active sessions after credential change');
    }
  }

  async requestPasswordReset(email: string, clientIp?: string) {
    const normalized = email.trim().toLowerCase();
    if (clientIp) this.enforceAuthRateLimit(`reset-ip:${clientIp}`, 15, 60_000);
    this.enforceAuthRateLimit(`reset:${normalized}`, 5, 60_000);
    try {
      const redirectTo = `${this.config?.get<string>('WEB_ORIGIN') ?? this.config?.getOrThrow<string>('WEB_ORIGIN') ?? ''}/reset-password`;
      await this.createAuthClient().auth.resetPasswordForEmail(normalized, { redirectTo });
    } catch {
      // Keep the response uniform; provider details can reveal whether an account exists.
      this.logger.warn('Password recovery request could not be completed');
    }
    return { accepted: true };
  }

  async completePasswordReset(newPassword: string, principal: RequestPrincipal, authorization?: string) {
    if (!isRecoveryJwt(authorization)) {
      throw new UnauthorizedException('A valid password recovery session is required');
    }
    if (newPassword.length < 8 || newPassword.length > 128) throw new BadRequestException('Password must be between 8 and 128 characters');
    const { error } = await this.supabase.client.auth.admin.updateUserById(principal.userId, { password: newPassword });
    if (error) throw new UnauthorizedException('Password recovery session is invalid or expired');
    await this.revokeOtherSessions(authorization);
    return { updated: true };
  }
  async changePassword(currentPassword: string, newPassword: string, principal: RequestPrincipal, authorization?: string, clientIp?: string) {
    if (clientIp) this.enforceAuthRateLimit(`pwchange-ip:${clientIp}`, 15, 60_000);
    this.enforceAuthRateLimit(`pwchange:${principal.userId}`, 5, 60_000);
    if (newPassword.length < 8 || newPassword.length > 128) throw new BadRequestException('Password must be between 8 and 128 characters');
    const { data, error } = await this.supabase.client.auth.admin.getUserById(principal.userId);
    if (error || !data.user?.email) throw new BadRequestException('Current password is incorrect');
    const { error: verificationError } = await this.createAuthClient().auth.signInWithPassword({ email: data.user.email, password: currentPassword });
    if (verificationError) throw new BadRequestException('Current password is incorrect');
    const { error: updateError } = await this.supabase.client.auth.admin.updateUserById(principal.userId, { password: newPassword });
    if (updateError) throw new BadRequestException('Password could not be updated');
    await this.revokeOtherSessions(authorization);
    return { updated: true };
  }
  async signUp(input: SignUpDto, clientIp?: string) {
    const email = input.email.trim().toLowerCase();
    if (clientIp) this.enforceAuthRateLimit(`signup-ip:${clientIp}`, 10, 60_000);
    this.enforceAuthRateLimit(`signup:${email}`, 5, 60_000);
    const { data, error } = await this.createAuthClient().auth.signUp({
      email, password: input.password,
      options: { data: { full_name: input.fullName.trim(), phone: input.phone.trim(), role: 'CUSTOMER' } },
    });
    if (error) throw new BadRequestException(error.message);
    return { user: data.user ? { id: data.user.id, email: data.user.email, role: 'CUSTOMER' } : null, session: data.session, needsEmailConfirmation: !data.session };
  }
  async signIn(input: SignInDto, clientIp?: string) {
    const email = input.email.trim().toLowerCase();
    if (clientIp) this.enforceAuthRateLimit(`signin-ip:${clientIp}`, 20, 60_000);
    this.enforceAuthRateLimit(`signin:${email}`, 10, 60_000);
    const { data, error } = await this.createAuthClient().auth.signInWithPassword({ email, password: input.password });
    if (error || !data.session || !data.user) throw new UnauthorizedException('Email or password is incorrect');
    const { data: profile, error: profileError } = await this.supabase.client.from('user_profiles').select('role,full_name,phone,department').eq('id', data.user.id).is('deleted_at', null).maybeSingle();
    if (profileError) throw profileError;
    if (!profile) throw new UnauthorizedException('Account profile is unavailable');
    return { user: { id: data.user.id, email: data.user.email, ...profile }, session: data.session };
  }
  async refresh(refreshToken: string, clientIp?: string) {
    if (clientIp) this.enforceAuthRateLimit(`refresh-ip:${clientIp}`, 30, 60_000);
    const { data, error } = await this.createAuthClient().auth.refreshSession({ refresh_token: refreshToken });
    if (error || !data.session) throw new UnauthorizedException('Session expired; please sign in again');
    return { session: data.session };
  }
  async signOut(authorization?: string) {
    const token = authorization?.match(/^Bearer\s+([^\s]+)$/i)?.[1];
    if (!token) throw new UnauthorizedException('Authentication required');
    const { error } = await this.supabase.client.auth.admin.signOut(token, 'local');
    if (error) throw error;
    return { signedOut: true };
  }
  async me(principal: RequestPrincipal) {
    const [{ data, error }, { data: auth, error: authError }] = await Promise.all([
      this.supabase.client.from('user_profiles').select('id,role,full_name,phone,department').eq('id', principal.userId).is('deleted_at', null).maybeSingle(),
      this.supabase.client.auth.admin.getUserById(principal.userId),
    ]);
    if (error) throw error;
    if (authError) throw authError;
    if (!data) throw new NotFoundException('Profile not found');
    return { ...data, email: auth.user?.email ?? '' };
  }
}
