import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/auth/current-user.decorator';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { Roles } from '../common/auth/roles.decorator';
import { StaffService } from './staff.service';
import { LeadReassignDto, LeadQueryDto, TaskOutcomeDto, TestRideRequestQueryDto, TestRideRequestStatusDto } from './staff.dto';

@ApiTags('staff-crm') @ApiBearerAuth() @Controller('staff')
export class CrmController {
  constructor(private readonly staff: StaffService) {}
  @Roles('ADMIN') @Get('test-ride-requests') testRideRequests(@Query() query: TestRideRequestQueryDto) { return this.staff.testRideRequests(query.page, query.pageSize, query.status); }
  @Roles('ADMIN') @Patch('test-ride-requests/:id/status') testRideRequestStatus(@Param('id', ParseUUIDPipe) id: string, @Body() body: TestRideRequestStatusDto, @CurrentUser() user: RequestPrincipal) { return this.staff.updateTestRideRequest(user, id, body.status, body.note); }
  @Roles('SELLER','ADMIN') @Get('leads') leads(@CurrentUser() user: RequestPrincipal, @Query() query: LeadQueryDto) { return this.staff.leads(user, query.page, query.pageSize, query.q, query.status); }
  @Roles('SELLER','ADMIN') @Get('leads/:id') lead(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: RequestPrincipal) { return this.staff.lead(user, id); }
  @Roles('SELLER','ADMIN') @Get('tasks') tasks(@CurrentUser() user: RequestPrincipal, @Query() query: PaginationQueryDto) { return this.staff.tasks(user, query.page, query.pageSize); }
  @Roles('SELLER','ADMIN') @Patch('tasks/:id/outcome') outcome(@Param('id', ParseUUIDPipe) id: string, @Body() body: TaskOutcomeDto, @CurrentUser() user: RequestPrincipal) { return this.staff.recordTaskOutcome(user, id, { ...body }); }
  @Roles('ADMIN') @Patch('leads/:id/owner') reassign(@Param('id', ParseUUIDPipe) id: string, @Body() body: LeadReassignDto, @CurrentUser() user: RequestPrincipal) { return this.staff.reassignLead(user, id, body.ownerSellerId); }
}
