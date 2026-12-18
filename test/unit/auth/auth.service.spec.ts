import { BadRequestException, HttpException, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthService } from '../../../src/auth/auth.service';
import type { SupabaseService } from '../../../src/common/supabase/supabase.service';

const makeRecoveryJwt = (payload: Record<string, unknown>) => {
  const hdr = Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `Bearer ${hdr}.${body}.sig`;
};

describe('AuthService', () => {
  const makeService = () => {
    const authClient = {
      auth: {
        resetPasswordForEmail: jest.fn().mockResolvedValue({ error: null }),
        signInWithPassword: jest.fn().mockResolvedValue({ data: { user: { id: 'u1' }, session: { access_token: 'tok' } }, error: null }),
        signUp: jest.fn().mockResolvedValue({ data: { user: { id: 'u2' }, session: null }, error: null }),
      },
    } as unknown as SupabaseClient;

    const supabase = {
      client: {
        auth: {
          admin: { updateUserById: jest.fn().mockResolvedValue({ error: null }) },
        },
        from: jest.fn().mockReturnValue({
          select: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'u1', role: 'CUSTOMER' }, error: null }) }) }) }),
        }),
      },
    } as unknown as SupabaseService;

    const config = { get: jest.fn().mockReturnValue('https://revhub.vn'), getOrThrow: jest.fn().mockReturnValue('https://revhub.vn') } as unknown as ConfigService;
    return { svc: new AuthService(supabase, () => authClient, config), authClient, supabase };
  };

  it('accepts password reset requests uniformly even if email client throws', async () => {
    const { svc, authClient } = makeService();
    (authClient.auth.resetPasswordForEmail as jest.Mock).mockRejectedValueOnce(new Error('smtp fail'));
    await expect(svc.requestPasswordReset(' User@Example.com ')).resolves.toEqual({ accepted: true });
  });

  it('rate limits excessive password reset requests for the same email', async () => {
    const { svc } = makeService();
    for (let i = 0; i < 5; i++) {
      await svc.requestPasswordReset('spam@revhub.vn');
    }
    await expect(svc.requestPasswordReset('spam@revhub.vn')).rejects.toThrow(HttpException);
  });

  it('rejects completePasswordReset without a recovery JWT', async () => {
    const { svc } = makeService();
    await expect(
      svc.completePasswordReset('NewPassword1!', { userId: 'u1', role: 'CUSTOMER' }, makeRecoveryJwt({ amr: [{ method: 'pwd' }] })),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects completePasswordReset when password length < 8', async () => {
    const { svc } = makeService();
    await expect(
      svc.completePasswordReset('short', { userId: 'u1', role: 'CUSTOMER' }, makeRecoveryJwt({ type: 'recovery' })),
    ).rejects.toThrow(BadRequestException);
  });

  it('updates password when recovery JWT and password length are valid', async () => {
    const { svc, supabase } = makeService();
    const res = await svc.completePasswordReset(
      'StrongPass123!',
      { userId: 'u1', role: 'CUSTOMER' },
      makeRecoveryJwt({ amr: [{ method: 'recovery' }] }),
    );
    expect(res).toEqual({ updated: true });
    expect(supabase.client.auth.admin.updateUserById).toHaveBeenCalledWith('u1', { password: 'StrongPass123!' });
  });

  it('throws UnauthorizedException if admin.updateUserById returns an error', async () => {
    const { svc, supabase } = makeService();
    (supabase.client.auth.admin.updateUserById as jest.Mock).mockResolvedValueOnce({ error: { message: 'expired' } });
    await expect(
      svc.completePasswordReset('StrongPass123!', { userId: 'u1', role: 'CUSTOMER' }, makeRecoveryJwt({ type: 'recovery' })),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('changes password when current password matches and rejects bad lengths or mismatches', async () => {
    const { svc, authClient, supabase } = makeService();
    await expect(svc.changePassword('old', 'short', { userId: 'u1', role: 'CUSTOMER' })).rejects.toThrow(BadRequestException);

    supabase.client.auth.admin.getUserById = jest.fn().mockResolvedValueOnce({ data: { user: null }, error: null });
    await expect(svc.changePassword('old', 'ValidPass123!', { userId: 'u1', role: 'CUSTOMER' })).rejects.toThrow(BadRequestException);

    supabase.client.auth.admin.getUserById = jest.fn().mockResolvedValue({ data: { user: { id: 'u1', email: 'u@revhub.vn' } }, error: null });
    (authClient.auth.signInWithPassword as jest.Mock).mockResolvedValueOnce({ error: { message: 'wrong' } });
    await expect(svc.changePassword('wrong', 'ValidPass123!', { userId: 'u1', role: 'CUSTOMER' })).rejects.toThrow(BadRequestException);

    (supabase.client.auth.admin.updateUserById as jest.Mock).mockResolvedValueOnce({ error: { message: 'fail' } });
    await expect(svc.changePassword('old', 'ValidPass123!', { userId: 'u1', role: 'CUSTOMER' })).rejects.toThrow(BadRequestException);

    await expect(svc.changePassword('old', 'ValidPass123!', { userId: 'u1', role: 'CUSTOMER' })).resolves.toEqual({ updated: true });
  });

  it('handles signUp success and error paths', async () => {
    const { svc, authClient } = makeService();
    await expect(svc.signUp({ email: 'New@RevHub.vn ', password: 'Password1!', fullName: 'Nguyen A', phone: '0901234567' })).resolves.toEqual({
      user: { id: 'u2', email: undefined, role: 'CUSTOMER' },
      session: null,
      needsEmailConfirmation: true,
    });
    (authClient.auth.signUp as jest.Mock).mockResolvedValueOnce({ data: { user: null, session: null }, error: { message: 'exists' } });
    await expect(svc.signUp({ email: 'dup@revhub.vn', password: 'Password1!', fullName: 'A', phone: '090' })).rejects.toThrow(BadRequestException);
  });

  it('handles signIn, refresh, signOut and me profile lookups', async () => {
    const { svc, authClient, supabase } = makeService();
    const res = await svc.signIn({ email: ' User@RevHub.vn ', password: 'Password1!' });
    expect(res.user).toEqual({ id: 'u1', email: undefined, role: 'CUSTOMER' });

    (authClient.auth.signInWithPassword as jest.Mock).mockResolvedValueOnce({ data: { user: null, session: null }, error: { message: 'bad' } });
    await expect(svc.signIn({ email: 'bad@revhub.vn', password: 'x' })).rejects.toThrow(UnauthorizedException);

    (supabase.client.from as jest.Mock).mockReturnValueOnce({
      select: () => ({ eq: () => ({ is: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }) }) }) }),
    });
    await expect(svc.signIn({ email: 'noprof@revhub.vn', password: 'x' })).rejects.toThrow(UnauthorizedException);

    authClient.auth.refreshSession = jest.fn().mockResolvedValueOnce({ data: { session: { access_token: 'new' } }, error: null });
    await expect(svc.refresh('rt-1')).resolves.toEqual({ session: { access_token: 'new' } });
    authClient.auth.refreshSession = jest.fn().mockResolvedValueOnce({ data: { session: null }, error: { message: 'expired' } });
    await expect(svc.refresh('rt-bad')).rejects.toThrow(UnauthorizedException);

    await expect(svc.signOut('Invalid')).rejects.toThrow(UnauthorizedException);
    supabase.client.auth.admin.signOut = jest.fn().mockResolvedValueOnce({ error: null });
    await expect(svc.signOut('Bearer tok123')).resolves.toEqual({ signedOut: true });

    supabase.client.auth.admin.getUserById = jest.fn().mockResolvedValueOnce({ data: { user: { email: 'u@revhub.vn' } }, error: null });
    await expect(svc.me({ userId: 'u1', role: 'CUSTOMER' })).resolves.toEqual({ id: 'u1', role: 'CUSTOMER', email: 'u@revhub.vn' });
  });

  it('enforces per-IP rate limits and revokes other sessions on password changes', async () => {
    const { svc, authClient, supabase } = makeService();
    const adminSignOut = jest.fn().mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { message: 'warn' } }).mockRejectedValueOnce(new Error('network'));
    supabase.client.auth.admin.signOut = adminSignOut;
    supabase.client.auth.admin.getUserById = jest.fn().mockResolvedValue({ data: { user: { id: 'u1', email: 'u@revhub.vn' } }, error: null });
    authClient.auth.refreshSession = jest.fn().mockResolvedValue({ data: { session: { access_token: 'new' } }, error: null });

    await expect(
      svc.completePasswordReset('StrongPass123!', { userId: 'u1', role: 'CUSTOMER' }, makeRecoveryJwt({ type: 'recovery' })),
    ).resolves.toEqual({ updated: true });
    expect(adminSignOut).toHaveBeenCalledWith(expect.any(String), 'others');

    await expect(
      svc.changePassword('old', 'ValidPass123!', { userId: 'u1', role: 'CUSTOMER' }, 'Bearer tok-change', '10.0.0.1'),
    ).resolves.toEqual({ updated: true });
    await expect(
      svc.changePassword('old', 'ValidPass123!', { userId: 'u1', role: 'CUSTOMER' }, 'Bearer tok-change-2', '10.0.0.1'),
    ).resolves.toEqual({ updated: true });

    await expect(svc.requestPasswordReset('ip1@revhub.vn', '10.0.0.2')).resolves.toEqual({ accepted: true });
    await expect(svc.signUp({ email: 'ip2@revhub.vn', password: 'Password1!', fullName: 'Nguyen A', phone: '0901234567' }, '10.0.0.3')).resolves.toMatchObject({ needsEmailConfirmation: true });
    await expect(svc.signIn({ email: 'ip3@revhub.vn', password: 'Password1!' }, '10.0.0.4')).resolves.toMatchObject({ user: { id: 'u1' } });
    await expect(svc.refresh('rt-1', '10.0.0.5')).resolves.toEqual({ session: { access_token: 'new' } });
  });
});
