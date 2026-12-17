import { BadRequestException, Controller, Headers, Param, ParseUUIDPipe, Post, Req, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../common/auth/current-user.decorator';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { Roles } from '../common/auth/roles.decorator';
import { Public } from '../common/auth/public.decorator';
import { PaymentsService } from './payments.service';

@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}
  @Public() @Post('webhook')
  webhook(@Req() request: Request, @Headers('stripe-signature') signature?: string) {
    if (!Buffer.isBuffer(request.body)) throw new BadRequestException('Webhook body is required');
    return this.payments.handleStripeWebhook(request.body, signature);
  }
  @ApiBearerAuth() @Roles('CUSTOMER') @Post('orders/:id/session')
  createSession(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: RequestPrincipal) {
    return this.payments.createCheckoutSession(id, user);
  }
  @ApiBearerAuth() @Roles('CUSTOMER') @Post('orders/:id/verify')
  verifySession(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: RequestPrincipal, @Query('session_id') sessionId?: string) {
    return this.payments.verifyCheckoutSession(id, user, sessionId);
  }
  @ApiBearerAuth() @Roles('CUSTOMER') @Post('orders/:id/local-result')
  localResult(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: RequestPrincipal, @Query('result') result?: string) {
    if (result !== 'success' && result !== 'cancel') throw new BadRequestException('Invalid local payment result');
    return this.payments.completeLocalDemo(id, result, user);
  }
}
