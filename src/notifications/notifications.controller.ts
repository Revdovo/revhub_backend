import { Controller, Get, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/auth/current-user.decorator';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { NotificationsService } from './notifications.service';
@ApiTags('notifications') @ApiBearerAuth() @Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}
  @Get() list(@CurrentUser() user: RequestPrincipal, @Query('page') page?: string, @Query('pageSize') pageSize?: string) {
    return this.notifications.list(user, Number(page) || 1, Number(pageSize) || 20);
  }
  @Patch(':id/read') read(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: RequestPrincipal) { return this.notifications.markRead(user, id); }
}
