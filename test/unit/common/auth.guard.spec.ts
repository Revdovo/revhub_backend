import { ExecutionContext, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard, type AuthenticatedRequest } from '../../../src/common/auth/auth.guard';
import { parseBearerToken, resolvePrincipal } from '../../../src/common/auth/auth.policy';
import type { SupabaseService } from '../../../src/common/supabase/supabase.service';

describe('Auth Policy & AuthGuard', () => {
  describe('parseBearerToken', () => {
    it('extracts token from valid Bearer header and ignores malformed headers', () => {
      // Arrange & Act & Assert
      expect(parseBearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi');
      expect(parseBearerToken('bearer token-123')).toBe('token-123');
      expect(parseBearerToken(undefined)).toBeNull();
      expect(parseBearerToken('Basic abc')).toBeNull();
      expect(parseBearerToken('Bearer too many parts')).toBeNull();
    });
  });

  describe('resolvePrincipal', () => {
    it('returns principal when token and active user profile role are valid', async () => {
      // Arrange
      const getUser = jest.fn().mockResolvedValue({ user: { id: 'u-1' }, error: null });
      const getProfile = jest.fn().mockResolvedValue({ profile: { role: 'SELLER' }, error: null });

      // Act
      const result = await resolvePrincipal('Bearer valid-jwt', getUser, getProfile);

      // Assert
      expect(result).toEqual({ kind: 'principal', principal: { userId: 'u-1', role: 'SELLER' } });
    });

    it('returns unauthorized when auth fails or profile role is invalid', async () => {
      // Arrange & Act
      const missing = await resolvePrincipal(undefined, jest.fn(), jest.fn());
      const authThrows = await resolvePrincipal('Bearer bad', jest.fn().mockRejectedValue(new Error('net')), jest.fn());
      const badRole = await resolvePrincipal(
        'Bearer ok',
        jest.fn().mockResolvedValue({ user: { id: 'u-2' }, error: null }),
        jest.fn().mockResolvedValue({ profile: { role: 'GUEST' }, error: null }),
      );

      // Assert
      expect(missing).toEqual({ kind: 'unauthorized' });
      expect(authThrows).toEqual({ kind: 'unauthorized' });
      expect(badRole).toEqual({ kind: 'unauthorized' });
    });

    it('returns unavailable when profile lookup errors or throws', async () => {
      // Arrange
      const getUser = jest.fn().mockResolvedValue({ user: { id: 'u-3' }, error: null });

      // Act
      const dbError = await resolvePrincipal(
        'Bearer ok',
        getUser,
        jest.fn().mockResolvedValue({ profile: null, error: { code: '57P01' } }),
      );
      const dbThrows = await resolvePrincipal('Bearer ok', getUser, jest.fn().mockRejectedValue(new Error('down')));

      // Assert
      expect(dbError).toEqual({ kind: 'unavailable' });
      expect(dbThrows).toEqual({ kind: 'unavailable' });
    });
  });

  describe('AuthGuard.canActivate', () => {
    const makeContext = (headers: Record<string, string | undefined> = {}) => {
      const req = { headers } as unknown as AuthenticatedRequest;
      const ctx = {
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({ getRequest: () => req }),
      } as unknown as ExecutionContext;
      return { ctx, req };
    };

    it('allows @Public routes without calling Supabase', async () => {
      // Arrange
      const reflector = { getAllAndOverride: jest.fn().mockReturnValue(true) } as unknown as Reflector;
      const supabase = { client: { auth: { getUser: jest.fn() } } } as unknown as SupabaseService;
      const guard = new AuthGuard(reflector, supabase);
      const { ctx } = makeContext();

      // Act
      const allowed = await guard.canActivate(ctx);

      // Assert
      expect(allowed).toBe(true);
      expect(supabase.client.auth.getUser).not.toHaveBeenCalled();
    });

    it('attaches authenticated principal to request on valid token', async () => {
      // Arrange
      const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) } as unknown as Reflector;
      const maybeSingle = jest.fn().mockResolvedValue({ data: { role: 'ADMIN' }, error: null });
      const supabase = {
        client: {
          auth: { getUser: jest.fn().mockResolvedValue({ data: { user: { id: 'admin-1' } }, error: null }) },
          from: jest.fn().mockReturnValue({
            select: () => ({ eq: () => ({ is: () => ({ maybeSingle }) }) }),
          }),
        },
      } as unknown as SupabaseService;
      const guard = new AuthGuard(reflector, supabase);
      const { ctx, req } = makeContext({ authorization: 'Bearer valid-token' });

      // Act
      const allowed = await guard.canActivate(ctx);

      // Assert
      expect(allowed).toBe(true);
      expect(req.user).toEqual({ userId: 'admin-1', role: 'ADMIN' });
    });

    it('throws UnauthorizedException for missing token and ServiceUnavailableException when profile DB fails', async () => {
      // Arrange
      const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) } as unknown as Reflector;
      const maybeSingle = jest.fn().mockResolvedValue({ data: null, error: { code: '53300' } });
      const supabase = {
        client: {
          auth: { getUser: jest.fn().mockResolvedValue({ data: { user: { id: 'u-1' } }, error: null }) },
          from: jest.fn().mockReturnValue({
            select: () => ({ eq: () => ({ is: () => ({ maybeSingle }) }) }),
          }),
        },
      } as unknown as SupabaseService;
      const guard = new AuthGuard(reflector, supabase);

      // Act & Assert
      await expect(guard.canActivate(makeContext({}).ctx)).rejects.toThrow(UnauthorizedException);
      await expect(guard.canActivate(makeContext({ authorization: 'Bearer tok' }).ctx)).rejects.toThrow(
        ServiceUnavailableException,
      );
    });
  });
});
