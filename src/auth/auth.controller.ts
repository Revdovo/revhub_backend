import { Body, Controller, Get, Headers, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { Public } from '../common/auth/public.decorator';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { AuthService } from './auth.service';
import { PasswordChangeDto, PasswordResetCompleteDto, PasswordResetRequestDto, RefreshTokenDto, SignInDto, SignUpDto } from './auth.dto';

@ApiTags('auth')
@ApiBearerAuth()
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}
  @Get('me') me(@CurrentUser() user: RequestPrincipal) { return this.auth.me(user); }
  @Public() @Post('password-reset') requestPasswordReset(@Body() body: PasswordResetRequestDto, @Req() req: Request) { return this.auth.requestPasswordReset(body.email, req.ip); }
  @Post('password-reset/complete') completePasswordReset(@Body() body: PasswordResetCompleteDto, @CurrentUser() user: RequestPrincipal, @Headers('authorization') authorization?: string) { return this.auth.completePasswordReset(body.newPassword, user, authorization); }
  @Post('password/change') changePassword(@Body() body: PasswordChangeDto, @CurrentUser() user: RequestPrincipal, @Headers('authorization') authorization: string | undefined, @Req() req: Request) { return this.auth.changePassword(body.currentPassword, body.newPassword, user, authorization, req.ip); }
  @Public() @Post('signup') signUp(@Body() body: SignUpDto, @Req() req: Request) { return this.auth.signUp(body, req.ip); }
  @Public() @Post('signin') signIn(@Body() body: SignInDto, @Req() req: Request) { return this.auth.signIn(body, req.ip); }
  @Public() @Post('refresh') refresh(@Body() body: RefreshTokenDto, @Req() req: Request) { return this.auth.refresh(body.refreshToken, req.ip); }
  @Post('signout') signOut(@Headers('authorization') authorization?: string) { return this.auth.signOut(authorization); }
}
