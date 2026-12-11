import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from '../../../src/common/auth/roles.guard';
import { canAccessRole } from '../../../src/common/auth/roles.policy';
import type { UserRole } from '../../../src/common/auth/auth.policy';

describe('Roles Policy & RolesGuard', () => {
  it('canAccessRole validates allowed roles strictly', () => {
    // Arrange & Act & Assert
    expect(canAccessRole('ADMIN', ['ADMIN'])).toBe(true);
    expect(canAccessRole('SELLER', ['SELLER', 'ADMIN'])).toBe(true);
    expect(canAccessRole('CUSTOMER', ['SELLER', 'ADMIN'])).toBe(false);
    expect(canAccessRole(undefined, ['CUSTOMER'])).toBe(false);
  });

  const makeContext = (role?: UserRole) =>
    ({
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({
        getRequest: () => ({ user: role ? { userId: 'u-1', role } : undefined }),
      }),
    }) as unknown as ExecutionContext;

  it('allows routes without @Roles metadata', () => {
    // Arrange
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(undefined) } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    // Act & Assert
    expect(guard.canActivate(makeContext('CUSTOMER'))).toBe(true);
  });

  it('allows matching role and throws ForbiddenException for unauthorized role', () => {
    // Arrange
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(['ADMIN']) } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    // Act & Assert
    expect(guard.canActivate(makeContext('ADMIN'))).toBe(true);
    expect(() => guard.canActivate(makeContext('SELLER'))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(makeContext(undefined))).toThrow(ForbiddenException);
  });
});
