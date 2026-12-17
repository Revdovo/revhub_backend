import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/auth/roles.decorator';
import { CurrentUser } from '../common/auth/current-user.decorator';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { AnalyticsService } from './analytics.service';
function windowDays(value?: string) { const days=Number(value??30); if(![7,30,90].includes(days)) throw new BadRequestException('windowDays must be 7, 30 or 90'); return days; }
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function parseOptionalSellerId(sellerId?: string) {
  const trimmed = sellerId?.trim();
  if (!trimmed) return undefined;
  if (!UUID_REGEX.test(trimmed)) throw new BadRequestException('sellerId must be a valid UUID');
  return trimmed;
}
@ApiTags('analytics') @ApiBearerAuth() @Controller()
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}
  @Roles('SELLER') @Get('staff/analytics/sales') seller(@CurrentUser() user:RequestPrincipal,@Query('windowDays') days?:string) { return this.analytics.sales(user,windowDays(days)); }
  @Roles('ADMIN') @Get('admin/analytics/sales') admin(@CurrentUser() user:RequestPrincipal,@Query('windowDays') days?:string,@Query('sellerId') sellerId?:string) { return this.analytics.sales(user,windowDays(days),parseOptionalSellerId(sellerId)); }
}
