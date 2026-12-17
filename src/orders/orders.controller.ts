import { BadRequestException, Body, Controller, Get, Headers, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/auth/current-user.decorator';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { Roles } from '../common/auth/roles.decorator';
import { OrderAppointmentDto, OrderTransitionDto } from './orders.dto';
import { OrdersService } from './orders.service';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
@ApiTags('orders') @ApiBearerAuth() @Controller('staff/orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}
  @Roles('SELLER','ADMIN') @Get() list(@Query() query: PaginationQueryDto, @CurrentUser() user: RequestPrincipal) { return this.orders.listStaffOrders(user, query.page, query.pageSize); }
  @Roles('SELLER','ADMIN') @Get(':id') detail(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: RequestPrincipal) { return this.orders.staffOrderDetail(id, user); }
  @Roles('SELLER','ADMIN') @Put(':id/appointment') appointment(@Param('id', ParseUUIDPipe) id: string, @Body() body: OrderAppointmentDto, @CurrentUser() user: RequestPrincipal) {
    return this.orders.staffScheduleAppointment(id, body.startsAt, user);
  }
  @Roles('SELLER','ADMIN') @Patch(':id/status') transition(@Param('id', ParseUUIDPipe) id: string, @Body() body: OrderTransitionDto, @CurrentUser() user: RequestPrincipal) {
    return this.orders.transition(id, body.status, body.reason, user);
  }
  @Roles('SELLER','ADMIN') @Post(':id/balance-payment') balance(@Param('id', ParseUUIDPipe) id: string, @Headers('idempotency-key') key: string | undefined, @CurrentUser() user: RequestPrincipal) {
    if (!key || !/^[A-Za-z0-9._:-]{8,128}$/.test(key)) throw new BadRequestException('A valid Idempotency-Key is required');
    return this.orders.recordDealerBalance(id, key, user);
  }
}
