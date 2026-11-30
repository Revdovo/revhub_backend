import { Injectable, Logger, OnModuleDestroy, OnModuleInit, NotFoundException } from '@nestjs/common';
import type { MessageEvent } from '@nestjs/common';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { concatMap, defer, filter, from, interval, map, merge, Observable, Subject, switchMap, takeWhile } from 'rxjs';
import { SupabaseService } from '../common/supabase/supabase.service';

type ChatChange = {
  kind: 'message' | 'conversation';
  conversationId: string;
  membershipChanged?: boolean;
  oldStatus?: string;
  newStatus?: string;
  oldSellerId?: string | null;
  newSellerId?: string | null;
};

@Injectable()
export class ChatbotRealtimeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ChatbotRealtimeService.name);
  private readonly changes = new Subject<ChatChange>();
  private channel?: RealtimeChannel;

  constructor(private readonly db: SupabaseService) {}

  onModuleInit() {
    this.channel = this.db.client.channel('revhub-chat-server-events')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chatbot_messages' }, (payload) => {
        const id = (payload.new as Record<string, unknown>)?.conversation_id;
        if (typeof id === 'string') this.changes.next({ kind: 'message', conversationId: id });
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'chatbot_conversations' }, (payload) => {
        const previous = payload.old as Record<string, unknown>;
        const next = payload.new as Record<string, unknown>;
        const id = next?.id;
        if (typeof id === 'string') this.changes.next({
          kind: 'conversation', conversationId: id,
          membershipChanged: previous?.status !== next?.status || previous?.assigned_seller_id !== next?.assigned_seller_id,
          oldStatus: typeof previous?.status === 'string' ? previous.status : undefined,
          newStatus: typeof next?.status === 'string' ? next.status : undefined,
          oldSellerId: typeof previous?.assigned_seller_id === 'string' ? previous.assigned_seller_id : null,
          newSellerId: typeof next?.assigned_seller_id === 'string' ? next.assigned_seller_id : null,
        });
      })
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') this.logger.warn(`Chat realtime channel ${status.toLowerCase()}`);
      });
  }

  async onModuleDestroy() {
    if (this.channel) await this.db.client.removeChannel(this.channel);
  }

  customerStream(conversationId: string, customerId: string): Observable<MessageEvent> {
    const events = defer(() => from(this.assertCustomerOwns(conversationId, customerId))).pipe(
      concatMap(() => this.changes.pipe(
        filter((change) => change.conversationId === conversationId),
        concatMap((change) => from(this.customerStillOwns(conversationId, customerId)).pipe(
          filter(Boolean), map(() => ({ type: 'chat', data: { type: change.kind, conversationId } } as MessageEvent)),
        )),
      )),
    );
    return merge(events, interval(20_000).pipe(map(() => ({ type: 'heartbeat', data: { type: 'heartbeat' } } as MessageEvent))));
  }

  staffInboxStream(userId: string, isAdmin: boolean): Observable<MessageEvent> {
    const events = this.changes.pipe(concatMap((change) => from(this.staffCanSee(userId, isAdmin, change)).pipe(
      filter((data): data is Record<string, unknown> => Boolean(data)),
      map((data) => ({ type: 'chat', data } as MessageEvent)),
    )));
    return merge(events, interval(20_000).pipe(map(() => ({ type: 'heartbeat', data: { type: 'heartbeat' } } as MessageEvent))));
  }

  staffConversationStream(conversationId: string, userId: string, isAdmin: boolean): Observable<MessageEvent> {
    type StreamItem = { allowed: boolean; data?: Record<string, unknown> };
    const events = defer(() => from(this.staffHasAccess(conversationId, userId, isAdmin))).pipe(
      switchMap((initiallyAllowed) => {
        if (!initiallyAllowed) throw new NotFoundException('Không tìm thấy hội thoại.');
        const changes = this.changes.pipe(
          filter((change) => change.conversationId === conversationId),
          concatMap((change) => from(this.staffConversationEvent(change, userId, isAdmin))),
        );
        const heartbeats = interval(20_000).pipe(map((): StreamItem => ({ allowed: true, data: { type: 'heartbeat' } })));
        return merge(changes, heartbeats).pipe(
          takeWhile((item) => item.allowed, true),
          filter((item) => Boolean(item.data)),
          map((item) => ({ type: 'chat', data: item.data! } as MessageEvent)),
        );
      }),
    );
    return events;
  }

  private async assertCustomerOwns(id: string, customerId: string) {
    if (!await this.customerStillOwns(id, customerId)) throw new NotFoundException('Không tìm thấy cuộc trò chuyện.');
  }

  private async customerStillOwns(id: string, customerId: string) {
    const { data, error } = await this.db.client.from('chatbot_conversations').select('id')
      .eq('id', id).eq('customer_id', customerId)
      .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`).maybeSingle();
    return !error && Boolean(data);
  }

  private async staffCanSee(userId: string, isAdmin: boolean, change: ChatChange): Promise<Record<string, unknown> | null> {
    if (change.kind === 'conversation') {
      if (!change.membershipChanged) return null;
      const wasVisible = isAdmin || change.oldStatus === 'WAITING_FOR_SELLER' || (change.oldStatus === 'HUMAN_ACTIVE' && change.oldSellerId === userId);
      const nowVisible = isAdmin || change.newStatus === 'WAITING_FOR_SELLER' || (change.newStatus === 'HUMAN_ACTIVE' && change.newSellerId === userId);
      return wasVisible || nowVisible ? { type: 'inbox_changed' } : null;
    }
    const { data, error } = await this.db.client.from('chatbot_conversations').select('status,assigned_seller_id')
      .eq('id', change.conversationId).or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`).maybeSingle();
    if (error || !data) return null;
    const canSee = data.status === 'WAITING_FOR_SELLER' || (data.status === 'HUMAN_ACTIVE' && (isAdmin || data.assigned_seller_id === userId));
    return canSee ? { type: 'message', conversationId: change.conversationId } : null;
  }

  private async staffHasAccess(id: string, userId: string, isAdmin: boolean) {
    const { data, error } = await this.db.client.from('chatbot_conversations').select('status,assigned_seller_id')
      .eq('id', id).or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`).maybeSingle();
    return !error && Boolean(data && (data.status === 'WAITING_FOR_SELLER' || (data.status === 'HUMAN_ACTIVE' && (isAdmin || data.assigned_seller_id === userId))));
  }

  private async staffConversationEvent(change: ChatChange, userId: string, isAdmin: boolean): Promise<{ allowed: boolean; data?: Record<string, unknown> }> {
    const allowed = await this.staffHasAccess(change.conversationId, userId, isAdmin);
    if (!allowed) return { allowed: false, data: change.kind === 'conversation' && change.membershipChanged ? { type: 'inbox_changed' } : undefined };
    if (change.kind === 'conversation') return { allowed: true, data: change.membershipChanged ? { type: 'inbox_changed' } : undefined };
    return { allowed: true, data: { type: 'message', conversationId: change.conversationId } };
  }
}
