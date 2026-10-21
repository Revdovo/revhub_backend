import { Controller, Get, Param, ParseUUIDPipe, Post, Query, Body } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/auth/current-user.decorator';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { CustomerService } from './customer.service';
import { CreateReviewDto } from './customer.dto';

@ApiTags('customer') @ApiBearerAuth() @Controller('customer')
export class CustomerController {
  constructor(private readonly customer: CustomerService) {}
  @Get('profile') profile(@CurrentUser() user: RequestPrincipal) { return this.customer.profile(user); }
  @Get('orders') orders(@CurrentUser() user: RequestPrincipal, @Query() query: PaginationQueryDto) { return this.customer.orders(user, query.page, query.pageSize); }
  @Get('orders/:id') order(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: RequestPrincipal) { return this.customer.order(id, user); }
  @Post('reviews') createReview(@Body() body: CreateReviewDto, @CurrentUser() user: RequestPrincipal) { return this.customer.createReview(body, user); }
}
