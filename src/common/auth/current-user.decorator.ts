import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { AuthenticatedRequest } from './auth.guard';
import type { RequestPrincipal } from './auth.policy';
export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext): RequestPrincipal => context.switchToHttp().getRequest<AuthenticatedRequest>().user!);
