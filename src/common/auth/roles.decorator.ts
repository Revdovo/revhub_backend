import { SetMetadata } from '@nestjs/common';
import type { UserRole } from './auth.policy';
export const ROLES_KEY = 'revhub:roles';
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
