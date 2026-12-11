import { BadRequestException, HttpException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthService } from '../../../src/auth/auth.service';
import type { SupabaseService } from '../../../src/common/supabase/supabase.service';

describe('AuthService', () => {
  const makeJwt = (payload: Record<string, unknown>) => {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url');
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${header}.${body}.sig`;
  };

  const setup = () => {
    const authClient = {
      auth: {
        signUp: jest.fn(),
        signInWithPassword: jest.fn(),
        refreshSession: jest.fn(),
        resetPasswordForEmail: jest.fn(),
      },
    };
    const maybeSingle = jest.fn();
    const supabase = {
      client: {
        auth: {
          admin: {
            updateUserById: jest.fn(),
            getUserById: jest.fn(),
            signOut: jest.fn(),
          },
        },
        from: jest.fn().mockReturnValue({
          select: () => ({ eq: () => ({ is: () => ({ maybeSingle }) }) }),
        }),
      },
    } as unknown as SupabaseService;
    const config = {
      get: jest.fn().mockReturnValue('https://revhub.example.com'),
    } as unknown as ConfigService;

    const service = new AuthService(supabase, () => authClient as unknown as SupabaseClient, config);
    return { service, authClient, supabase, maybeSingle };
  };

  it('signs up a new customer and normalizes email', async () => {
    // Arrange
    const { service, authClient } = setup();
    authClient.auth.signUp.mockResolvedValue({
      data: { user: { id: 'u-1', email: 'alice@example.com' }, session: null },
      error: null,
    });

    // Act
    const result = await service.signUp({
      email: '  ALICE@Example.com ',
      password: 'Password123!',
      fullName: 'Alice Nguyen',
      phone: '0901234567',
    });

    // Assert
    expect(result.user).toEqual({ id: 'u-1', email: 'alice@example.com', role: 'CUSTOMER' });
    expect(result.needsEmailConfirmation).toBe(true);
  });

  it('signs in a user with active profile and rejects invalid credentials or missing profile', async () => {
    // Arrange
    const { service, authClient, maybeSingle } = setup();
    authClient.auth.signInWithPassword.mockResolvedValueOnce({
      data: { user: { id: 'u-1', email: 'a@b.com' }, session: { access_token: 'tok' } },
      error: null,
    });
    maybeSingle.mockResolvedValueOnce({ data: { role: 'CUSTOMER', full_name: 'Alice', phone: '090' }, error: null });

    // Act
    const ok = await service.signIn({ email: 'a@b.com', password: 'Password123!' });

    // Assert
    expect(ok.user.role).toBe('CUSTOMER');
    expect(ok.session.access_token).toBe('tok');

    // Invalid credentials
    authClient.auth.signInWithPassword.mockResolvedValueOnce({ data: { user: null, session: null }, error: { message: 'bad' } });
    await expect(service.signIn({ email: 'a@b.com', password: 'wrong' })).rejects.toThrow(UnauthorizedException);

    // Missing profile
    authClient.auth.signInWithPassword.mockResolvedValueOnce({
      data: { user: { id: 'u-2', email: 'x@b.com' }, session: { access_token: 'tok' } },
      error: null,
    });
    maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    await expect(service.signIn({ email: 'x@b.com', password: 'Password123!' })).rejects.toThrow(UnauthorizedException);
  });

  it('enforces recovery JWT claim on completePasswordReset', async () => {
    // Arrange
    const { service, supabase } = setup();
    const normalToken = `Bearer ${makeJwt({ amr: [{ method: 'password' }] })}`;
    const recoveryToken = `Bearer ${makeJwt({ amr: [{ method: 'recovery' }] })}`;
    (supabase.client.auth.admin.updateUserById as jest.Mock).mockResolvedValue({ error: null });

    // Act & Assert
    await expect(
      service.completePasswordReset('NewPassword123!', { userId: 'u-1', role: 'CUSTOMER' }, normalToken),
    ).rejects.toThrow(UnauthorizedException);

    await expect(
      service.completePasswordReset('short', { userId: 'u-1', role: 'CUSTOMER' }, recoveryToken),
    ).rejects.toThrow(BadRequestException);

    const res = await service.completePasswordReset('NewPassword123!', { userId: 'u-1', role: 'CUSTOMER' }, recoveryToken);
    expect(res).toEqual({ updated: true });
  });

  it('verifies current password before updating in changePassword', async () => {
    // Arrange
    const { service, authClient, supabase } = setup();
    (supabase.client.auth.admin.getUserById as jest.Mock).mockResolvedValue({
      data: { user: { email: 'alice@example.com' } },
      error: null,
    });
    authClient.auth.signInWithPassword.mockResolvedValueOnce({ error: null });
    (supabase.client.auth.admin.updateUserById as jest.Mock).mockResolvedValue({ error: null });

    // Act
    const result = await service.changePassword('OldPass123!', 'NewPass123!', { userId: 'u-1', role: 'CUSTOMER' });

    // Assert
    expect(result).toEqual({ updated: true });

    // Wrong current password
    authClient.auth.signInWithPassword.mockResolvedValueOnce({ error: { message: 'invalid' } });
    await expect(
      service.changePassword('WrongPass', 'NewPass123!', { userId: 'u-1', role: 'CUSTOMER' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('handles refresh, signOut, me, and uniform password reset with rate limiting', async () => {
    // Arrange
    const { service, authClient, supabase, maybeSingle } = setup();
    authClient.auth.refreshSession.mockResolvedValueOnce({ data: { session: { access_token: 'new-tok' } }, error: null });
    (supabase.client.auth.admin.signOut as jest.Mock).mockResolvedValueOnce({ error: null });
    (supabase.client.auth.admin.getUserById as jest.Mock).mockResolvedValueOnce({
      data: { user: { email: 'alice@example.com' } },
      error: null,
    });
    maybeSingle.mockResolvedValueOnce({ data: { id: 'u-1', role: 'CUSTOMER', full_name: 'Alice' }, error: null });

    // Act
    const refreshed = await service.refresh('ref-tok');
    const signedOut = await service.signOut('Bearer tok-123');
    const me = await service.me({ userId: 'u-1', role: 'CUSTOMER' });

    // Assert
    expect(refreshed.session.access_token).toBe('new-tok');
    expect(signedOut).toEqual({ signedOut: true });
    expect(me).toMatchObject({ id: 'u-1', email: 'alice@example.com' });

    // Missing token on signOut
    await expect(service.signOut(undefined)).rejects.toThrow(UnauthorizedException);

    // Missing profile on me
    (supabase.client.auth.admin.getUserById as jest.Mock).mockResolvedValueOnce({ data: { user: {} }, error: null });
    maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    await expect(service.me({ userId: 'missing', role: 'CUSTOMER' })).rejects.toThrow(NotFoundException);

    // Rate limit on requestPasswordReset (>5 calls within window)
    authClient.auth.resetPasswordForEmail.mockResolvedValue({ error: null });
    for (let i = 0; i < 5; i++) {
      await expect(service.requestPasswordReset('spam@example.com')).resolves.toEqual({ accepted: true });
    }
    await expect(service.requestPasswordReset('spam@example.com')).rejects.toThrow(HttpException);
  });
});
