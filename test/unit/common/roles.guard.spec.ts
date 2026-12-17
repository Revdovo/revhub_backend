import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from '../../../src/common/auth/roles.guard';
import { canAccessRole } from '../../../src/common/auth/roles.policy';
import type { UserRole } from '../../../src/common/auth/auth.policy';

describe('RolesGuard & roles.policy', () => {
  const makeContext = (role?: UserRole): ExecutionContext =>
    ({
      getHandler: () => jest.fn(),
      getClass: () => jest.fn(),
      switchToHttp: () => ({ getRequest: () => ({ user: role ? { userId: 'u1', role } : undefined }) }),
    }) as unknown as ExecutionContext;

  it('allows access when no @Roles metadata is present', () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(undefined) } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(guard.canActivate(makeContext(undefined))).toBe(true);
  });

  it('allows access when @Roles metadata is an empty array', () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue([]) } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(guard.canActivate(makeContext(undefined))).toBe(true);
  });

  it('throws ForbiddenException when principal is missing on protected route', () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(['ADMIN']) } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(() => guard.canActivate(makeContext(undefined))).toThrow(ForbiddenException);
  });

  it('throws ForbiddenException when CUSTOMER attempts SELLER/ADMIN route', () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(['SELLER', 'ADMIN']) } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(() => guard.canActivate(makeContext('CUSTOMER'))).toThrow(ForbiddenException);
  });

  it('allows SELLER on SELLER/ADMIN route', () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(['SELLER', 'ADMIN']) } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(guard.canActivate(makeContext('SELLER'))).toBe(true);
  });

  it('allows ADMIN on ADMIN-only route', () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(['ADMIN']) } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(guard.canActivate(makeContext('ADMIN'))).toBe(true);
  });

  describe('canAccessRole matrix', () => {
    it.each<[UserRole | undefined, UserRole[], boolean]>([
      [undefined, ['CUSTOMER'], false],
      ['CUSTOMER', ['CUSTOMER'], true],
      ['CUSTOMER', ['ADMIN'], false],
      ['SELLER', ['SELLER', 'ADMIN'], true],
      ['ADMIN', ['SELLER', 'ADMIN'], true],
    ])('canAccessRole(%s, %j) === %s', (role, allowed, expected) => {
      expect(canAccessRole(role, allowed)).toBe(expected);
    });
  });
});
