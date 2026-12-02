import { Body, Controller, Get, Headers, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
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
  @Public() @Post('password-reset') requestPasswordReset(@Body() body: PasswordResetRequestDto) { return this.auth.requestPasswordReset(body.email); }
  @Post('password-reset/complete') completePasswordReset(@Body() body: PasswordResetCompleteDto, @CurrentUser() user: RequestPrincipal, @Headers('authorization') authorization?: string) { return this.auth.completePasswordReset(body.newPassword, user, authorization); }
  @Post('password/change') changePassword(@Body() body: PasswordChangeDto, @CurrentUser() user: RequestPrincipal) { return this.auth.changePassword(body.currentPassword, body.newPassword, user); }
  @Public() @Post('signup') signUp(@Body() body: SignUpDto) { return this.auth.signUp(body); }
  @Public() @Post('signin') signIn(@Body() body: SignInDto) { return this.auth.signIn(body); }
  @Public() @Post('refresh') refresh(@Body() body: RefreshTokenDto) { return this.auth.refresh(body.refreshToken); }
  @Post('signout') signOut(@Headers('authorization') authorization?: string) { return this.auth.signOut(authorization); }
}
