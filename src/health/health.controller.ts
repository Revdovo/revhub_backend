import { Controller, Get, HttpCode, HttpStatus } from '@nestjs/common';
import { Public } from '../common/auth/public.decorator';
import { HealthService } from './health.service';

@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Public()
  @Get('live')
  @HttpCode(HttpStatus.OK)
  live() { return { status: 'ok' }; }

  @Public()
  @Get('ready')
  ready() { return this.health.readiness(); }
}
