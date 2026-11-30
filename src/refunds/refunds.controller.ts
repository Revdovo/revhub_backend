import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { Roles } from '../common/auth/roles.decorator';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { PaymentsService } from '../payments/payments.service';
import { CreateRefundRequestDto, RefundDecisionDto } from './refunds.dto';
@ApiTags('refunds') @ApiBearerAuth() @Controller()
export class RefundsController {
  constructor(private readonly payments: PaymentsService) {}
  @Roles('CUSTOMER') @Post('customer/orders/:id/refund-requests') request(@Param('id',ParseUUIDPipe) id: string,@Body() body: CreateRefundRequestDto,@CurrentUser() user: RequestPrincipal) { return this.payments.createCustomerDepositRefundRequest(id,body.reason,user); }
  @Roles('ADMIN') @Get('admin/refund-requests') list(@Query() query: PaginationQueryDto,@Query('status') status?: string) {
    if (status && !['PENDING','PROCESSING','REFUNDED','REJECTED','FAILED'].includes(status)) throw new BadRequestException('Invalid refund request status');
    return this.payments.adminRefundRequests(query.page,query.pageSize,status);
  }
  @Roles('ADMIN') @Patch('admin/refund-requests/:id/decision') decide(@Param('id',ParseUUIDPipe) id:string,@Body() body:RefundDecisionDto,@CurrentUser() user:RequestPrincipal) { return this.payments.decideDepositRefund(id,body.decision,body.reason,user); }
}
