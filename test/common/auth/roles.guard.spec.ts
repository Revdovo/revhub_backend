import { canAccessRole } from '../../../src/common/auth/roles.policy';
describe('roles policy', () => {
  it('allows only explicitly listed profile roles', () => {
    expect(canAccessRole('SELLER', ['SELLER', 'ADMIN'])).toBe(true);
    expect(canAccessRole('CUSTOMER', ['SELLER', 'ADMIN'])).toBe(false);
    expect(canAccessRole(undefined, ['ADMIN'])).toBe(false);
  });
});
