import { UnauthorizedException } from '@nestjs/common';
import type { SupabaseService } from '../../src/common/supabase/supabase.service';
import { AuthService } from '../../src/auth/auth.service';

describe('AuthService signIn', () => {
  it('authenticates with the isolated auth client and reads the profile with the service client', async () => {
    let serviceClientHasUserSession = false;
    const user = { id: 'customer-a', email: 'customer@example.test' };
    const session = { access_token: 'access-token', refresh_token: 'refresh-token' };
    const profile = { role: 'CUSTOMER', full_name: 'Customer A', phone: '0900000000', department: null };

    const authClient = {
      auth: { signInWithPassword: jest.fn().mockResolvedValue({ data: { user, session }, error: null }) },
    };
    const createAuthClient = jest.fn().mockReturnValue(authClient);
    const profileQuery = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      is: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockImplementation(async () => ({
        data: serviceClientHasUserSession ? null : profile,
        error: null,
      })),
    };
    const serviceClient = {
      auth: {
        signInWithPassword: jest.fn().mockImplementation(async () => {
          serviceClientHasUserSession = true;
          return { data: { user, session }, error: null };
        }),
      },
      from: jest.fn().mockReturnValue(profileQuery),
    };

    const service = new AuthService({ client: serviceClient } as unknown as SupabaseService, createAuthClient);
    const result = await service.signIn({ email: user.email, password: 'valid-password' });

    expect(createAuthClient).toHaveBeenCalledTimes(1);
    expect(authClient.auth.signInWithPassword).toHaveBeenCalledWith({ email: user.email, password: 'valid-password' });
    expect(serviceClient.auth.signInWithPassword).not.toHaveBeenCalled();
    expect(serviceClient.from).toHaveBeenCalledWith('user_profiles');
    expect(result.user.role).toBe('CUSTOMER');
    expect(result.session).toBe(session);
  });
});

describe('AuthService password recovery', () => {
  it('returns the same accepted response for a recovery request without exposing provider errors', async () => {
    const auth = { resetPasswordForEmail: jest.fn().mockResolvedValue({ error: new Error('unknown user') }) };
    const service = new AuthService({ client: { auth: { admin: {} } } } as unknown as SupabaseService,
      jest.fn().mockReturnValue({ auth }) as never, { get: () => 'https://revhub.example' } as never);
    await expect(service.requestPasswordReset('missing@example.test')).resolves.toEqual({ accepted: true });
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith('missing@example.test', { redirectTo: 'https://revhub.example/reset-password' });
  });
});
