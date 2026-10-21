import type { UserRole } from './auth.policy';
export function canAccessRole(role: UserRole | undefined, allowed: readonly UserRole[]): boolean {
  return role !== undefined && allowed.includes(role);
}
