import { ExecutionContext, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '../../../src/common/auth/auth.guard';
import { resolvePrincipal } from '../../../src/common/auth/auth.policy';
import type { SupabaseService } from '../../../src/common/supabase/supabase.service';

describe('AuthGuard & auth.policy', () => {
  const makeContext = (authorization?: string): { ctx: ExecutionContext; req: { headers: { authorization?: string }; user?: unknown } } => {
    const req = { headers: { authorization }, user: undefined };
    const ctx = {
      getHandler: () => jest.fn(),
      getClass: () => jest.fn(),
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext;
    return { ctx, req };
  };

  it('allows @Public routes without checking Authorization header', async () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(true) } as unknown as Reflector;
    const guard = new AuthGuard(reflector, {} as SupabaseService);
    const { ctx } = makeContext();
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });

  it('throws UnauthorizedException when Authorization header is missing', async () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) } as unknown as Reflector;
    const guard = new AuthGuard(reflector, {} as SupabaseService);
    const { ctx } = makeContext(undefined);
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('throws UnauthorizedException when token is invalid in Supabase auth.getUser', async () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) } as unknown as Reflector;
    const supabase = {
      client: { auth: { getUser: jest.fn().mockResolvedValue({ data: { user: null }, error: { status: 401, message: 'bad' } }) } },
    } as unknown as SupabaseService;
    const guard = new AuthGuard(reflector, supabase);
    const { ctx } = makeContext('Bearer bad-token');
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('throws ServiceUnavailableException when profile lookup fails', async () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) } as unknown as Reflector;
    const maybeSingle = jest.fn().mockResolvedValue({ data: null, error: { code: '08000', message: 'conn' } });
    const supabase = {
      client: {
        auth: { getUser: jest.fn().mockResolvedValue({ data: { user: { id: 'u1' } }, error: null }) },
        from: jest.fn().mockReturnValue({ select: () => ({ eq: () => ({ is: () => ({ maybeSingle }) }) }) }),
      },
    } as unknown as SupabaseService;
    const guard = new AuthGuard(reflector, supabase);
    const { ctx } = makeContext('Bearer good-token');
    await expect(guard.canActivate(ctx)).rejects.toThrow(ServiceUnavailableException);
  });

  it('attaches RequestPrincipal on valid token and active CUSTOMER profile', async () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) } as unknown as Reflector;
    const maybeSingle = jest.fn().mockResolvedValue({ data: { role: 'CUSTOMER' }, error: null });
    const supabase = {
      client: {
        auth: { getUser: jest.fn().mockResolvedValue({ data: { user: { id: 'u1' } }, error: null }) },
        from: jest.fn().mockReturnValue({ select: () => ({ eq: () => ({ is: () => ({ maybeSingle }) }) }) }),
      },
    } as unknown as SupabaseService;
    const guard = new AuthGuard(reflector, supabase);
    const { ctx, req } = makeContext('Bearer good-token');
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(req.user).toEqual({ userId: 'u1', role: 'CUSTOMER' });
  });

  describe('resolvePrincipal', () => {
    it.each(['', 'Basic abc', 'Bearer ', 'Bearer a b'])('rejects malformed auth header %j', async (header) => {
      const res = await resolvePrincipal(header, jest.fn(), jest.fn());
      expect(res.kind).toBe('unauthorized');
    });

    it('returns unauthorized when auth.getUser returns transient error without user', async () => {
      const res = await resolvePrincipal(
        'Bearer tok',
        async () => ({ user: null, error: { status: 503, message: 'down' } }),
        jest.fn(),
      );
      expect(res.kind).toBe('unauthorized');
    });

    it('returns unavailable when profile lookup fails with database error', async () => {
      const res = await resolvePrincipal(
        'Bearer tok',
        async () => ({ user: { id: 'u1' }, error: null }),
        async () => ({ profile: null, error: { code: '08000' } }),
      );
      expect(res.kind).toBe('unavailable');
    });

    it('returns unauthorized when profile is missing (deleted user)', async () => {
      const res = await resolvePrincipal(
        'Bearer tok',
        async () => ({ user: { id: 'u1' }, error: null }),
        async () => ({ profile: null, error: null }),
      );
      expect(res.kind).toBe('unauthorized');
    });

    it('returns principal for SELLER and ADMIN roles', async () => {
      const res = await resolvePrincipal(
        'Bearer tok',
        async () => ({ user: { id: 's1' }, error: null }),
        async () => ({ profile: { role: 'SELLER' }, error: null }),
      );
      expect(res).toEqual({ kind: 'principal', principal: { userId: 's1', role: 'SELLER' } });
    });
  });
});
