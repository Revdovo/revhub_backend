import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { Roles } from '../common/auth/roles.decorator';
import { StaffService } from './staff.service';
@ApiTags('admin') @ApiBearerAuth() @Controller('admin')
export class AdminController {
  constructor(private readonly staff: StaffService) {}
  @Roles('ADMIN') @Get('settings') settings() { return this.staff.settings(); }
  @Roles('ADMIN') @Get('audit') audit(@Query() query: PaginationQueryDto) { return this.staff.audit(query.page, Math.min(query.pageSize, 100)); }
}
