import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/auth/current-user.decorator';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { Roles } from '../common/auth/roles.decorator';
import { StaffService } from './staff.service';

@ApiTags('staff-crm') @ApiBearerAuth() @Controller('staff')
export class CrmController {
  constructor(private readonly staff: StaffService) {}
  @Roles('SELLER','ADMIN') @Get('leads') leads(@CurrentUser() user: RequestPrincipal, @Query() query: PaginationQueryDto) { return this.staff.leads(user, query.page, query.pageSize); }
  @Roles('SELLER','ADMIN') @Get('tasks') tasks(@CurrentUser() user: RequestPrincipal, @Query() query: PaginationQueryDto) { return this.staff.tasks(user, query.page, query.pageSize); }
}
