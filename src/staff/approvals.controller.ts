import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/auth/current-user.decorator';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { Roles } from '../common/auth/roles.decorator';
import { StaffService } from './staff.service';
import { ApprovalCreateDto, ApprovalDecisionDto } from './staff.dto';
@ApiTags('approvals') @ApiBearerAuth() @Controller('staff/approvals')
export class ApprovalsController {
  constructor(private readonly staff: StaffService) {}
  @Roles('SELLER','ADMIN') @Get() list(@CurrentUser() user: RequestPrincipal, @Query() query: PaginationQueryDto) { return this.staff.approvals(user, query.page, query.pageSize); }
  @Roles('SELLER') @Post() create(@CurrentUser() user: RequestPrincipal, @Body() body: ApprovalCreateDto) { return this.staff.createApproval(user, { ...body }); }
  @Roles('ADMIN') @Patch(':id') decide(@CurrentUser() user: RequestPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: ApprovalDecisionDto) { return this.staff.decideApproval(user, id, { ...body }); }
}
