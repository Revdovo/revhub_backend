import { Injectable } from '@nestjs/common';
import { StaffRepository } from './staff.repository';
import type { RequestPrincipal } from '../common/auth/auth.policy';
@Injectable()
export class StaffService {
  constructor(private readonly repository: StaffRepository) {}
  leads(user: RequestPrincipal, page: number, pageSize: number) { return this.repository.leads(user, page, pageSize); }
  tasks(user: RequestPrincipal, page: number, pageSize: number) { return this.repository.tasks(user, page, pageSize); }
  approvals(user: RequestPrincipal, page: number, pageSize: number) { return this.repository.approvals(user, page, pageSize); }
  settings() { return this.repository.settings(); }
  audit(page: number, pageSize: number) { return this.repository.audit(page, pageSize); }
}
