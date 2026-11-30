import { Injectable, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../common/supabase/supabase.service';
import type { RequestPrincipal } from '../common/auth/auth.policy';
@Injectable()
export class NotificationsService {
  constructor(private readonly supabase: SupabaseService) {}
  async list(user: RequestPrincipal, page: number, pageSize: number) {
    const size = Math.min(50, Math.max(1, pageSize));
    const currentPage = Math.max(1, page);
    const from = (currentPage - 1) * size;
    const query = this.supabase.client.from('user_notifications').select('id,type,title,body,entity_type,entity_id,created_at,read_at', { count: 'exact' }).eq('recipient_id', user.userId);
    const [{ data, error, count }, { count: unread, error: unreadError }] = await Promise.all([
      query.order('created_at', { ascending: false }).range(from, from + size - 1),
      this.supabase.client.from('user_notifications').select('id', { count: 'exact', head: true }).eq('recipient_id', user.userId).is('read_at', null),
    ]);
    if (error) throw error;
    if (unreadError) throw unreadError;
    return { data: data ?? [], page: currentPage, pageSize: size, total: count ?? 0, unread: unread ?? 0 };
  }
  async markRead(user: RequestPrincipal, id: string) {
    const { data, error } = await this.supabase.client.from('user_notifications').update({ read_at: new Date().toISOString() }).eq('id', id).eq('recipient_id', user.userId).is('read_at', null).select('id,read_at').maybeSingle();
    if (error) throw error;
    if (data) return data;
    const { data: existing, error: lookupError } = await this.supabase.client.from('user_notifications').select('id,read_at').eq('id', id).eq('recipient_id', user.userId).maybeSingle();
    if (lookupError) throw lookupError;
    if (!existing) throw new NotFoundException('Notification not found');
    return existing;
  }
}
