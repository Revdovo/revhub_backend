import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, UnauthorizedException, ConflictException, BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { SupabaseService } from '../common/supabase/supabase.service';

export type ChatConversationStatus = 'AI_ACTIVE' | 'WAITING_FOR_SELLER' | 'HUMAN_ACTIVE' | 'CLOSED';
export type ChatSender = 'CUSTOMER' | 'AI' | 'SELLER' | 'SYSTEM';
export interface ChatProductCard { productModelId: string; name: string; slug: string; price: number; }
export interface StoredChatMessage { id: string; conversation_id: string; sender: ChatSender; message: string; card: ChatProductCard | null; created_at: string; }

const EXPIRY_DAYS = 90;
const tokenDigest = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class ChatbotConversationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ChatbotConversationsService.name);
  private cleanupTimer?: NodeJS.Timeout;
  constructor(private readonly db: SupabaseService) {}

  onModuleInit() {
    this.cleanupTimer = setInterval(() => void this.cleanupExpired(), 24 * 60 * 60 * 1000);
    this.cleanupTimer.unref?.();
    void this.cleanupExpired();
  }

  onModuleDestroy() { if (this.cleanupTimer) clearInterval(this.cleanupTimer); }

  async create(clientIp: string) {
    const ipHash = tokenDigest(clientIp || 'unknown');
    const { count } = await this.db.client.from('chatbot_conversations').select('id', { count: 'exact', head: true }).eq('client_ip_hash', ipHash).gt('expires_at', new Date().toISOString());
    if ((count ?? 0) >= 5) throw new HttpException('Session limit reached', HttpStatus.TOO_MANY_REQUESTS);
    const accessToken = randomBytes(32).toString('base64url');
    const { data, error } = await this.db.client.from('chatbot_conversations').insert({
      access_token_hash: tokenDigest(accessToken),
      client_ip_hash: ipHash,
      expires_at: new Date(Date.now() + EXPIRY_DAYS * 86400000).toISOString(),
    }).select('id,expires_at,status').single();
    if (error || !data) throw new BadRequestException('Không thể tạo phiên chat lúc này.');
    return { sessionId: data.id, accessToken, expiresAt: data.expires_at, expiresInSeconds: EXPIRY_DAYS * 86400, status: data.status };
  }

  async createForCustomer(customerId: string) {
    const { count, error: countError } = await this.db.client.from('chatbot_conversations')
      .select('id', { count: 'exact', head: true })
      .eq('customer_id', customerId)
      .in('status', ['AI_ACTIVE', 'WAITING_FOR_SELLER']);
    if (!countError && (count ?? 0) >= 20) {
      throw new HttpException('Bạn đã đạt giới hạn số cuộc trò chuyện đang mở.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const accessToken = randomBytes(32).toString('base64url');
    const { data, error } = await this.db.client.from('chatbot_conversations').insert({
      customer_id: customerId,
      access_token_hash: tokenDigest(accessToken),
      client_ip_hash: tokenDigest('account-linked'),
      expires_at: null,
    }).select('id,status,created_at').single();
    if (error || !data) throw new BadRequestException('Không thể tạo phiên chat lúc này.');
    return { sessionId: data.id, status: data.status as ChatConversationStatus, createdAt: data.created_at };
  }

  async listForCustomer(customerId: string) {
    const { data, error } = await this.db.client.from('chatbot_conversations')
      .select('id,status,assigned_seller_id,created_at,updated_at')
      .eq('customer_id', customerId)
      .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
      .order('updated_at', { ascending: false }).limit(100);
    if (error) throw new BadRequestException('Không tải được lịch sử chat. Vui lòng kiểm tra kết nối rồi mở lại cuộc trò chuyện.');
    const rows = data ?? [];
    const ids = rows.map((row: any) => row.id);
    const { data: latest } = ids.length
      ? await this.db.client.from('chatbot_messages').select('id,conversation_id,sender,message,card,created_at').in('conversation_id', ids).order('created_at', { ascending: false }).limit(ids.length * 2)
      : { data: [] };
    const previews = new Map<string, StoredChatMessage>();
    for (const item of (latest ?? []) as StoredChatMessage[]) if (!previews.has(item.conversation_id)) previews.set(item.conversation_id, item);
    return rows.map((row: any) => ({ id: row.id, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at, lastMessage: previews.get(row.id) }));
  }

  async customerConversation(id: string, customerId: string, after?: string) {
    const { data, error } = await this.db.client.from('chatbot_conversations')
      .select('id,status,assigned_seller_id,created_at,updated_at')
      .eq('id', id).eq('customer_id', customerId)
      .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`).maybeSingle();
    if (error || !data) throw new NotFoundException('Không tìm thấy cuộc trò chuyện.');
    const row: any = data;
    const stored = await this.messages(id, after);
    return { id: row.id, status: row.status as ChatConversationStatus, assignedSellerName: row.assigned_seller_id ? await this.sellerName(row.assigned_seller_id) : undefined, createdAt: row.created_at, updatedAt: row.updated_at, messages: stored.map(({ id: messageId, sender, message, card, created_at }) => ({ id: messageId, sender, message, card, createdAt: created_at })) };
  }

  async authorizeCustomerAccount(id: string, customerId: string) {
    const { data, error } = await this.db.client.from('chatbot_conversations').select('*')
      .eq('id', id).eq('customer_id', customerId)
      .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`).maybeSingle();
    if (error || !data) throw new NotFoundException('Không tìm thấy cuộc trò chuyện.');
    return data;
  }

  async bindLegacyConversation(id: string, accessToken: string, customerId: string) {
    const authorized = await this.authorizeCustomer(id, accessToken);
    if (authorized.customer_id && authorized.customer_id !== customerId) throw new NotFoundException('Không tìm thấy cuộc trò chuyện.');
    if (authorized.customer_id === customerId) return this.customerConversation(id, customerId);
    const { data, error } = await this.db.client.rpc('bind_legacy_chatbot_conversation', {
      p_conversation_id: id,
      p_access_token_hash: tokenDigest(accessToken),
      p_customer_id: customerId,
    });
    if (error || data !== true) throw new ConflictException('Không thể liên kết phiên chat cũ với tài khoản này.');
    return this.customerConversation(id, customerId);
  }

  async authorizeCustomer(conversationId: string, accessToken: string) {
    if (!accessToken || accessToken.length > 100) throw new UnauthorizedException('Phiên chat không hợp lệ.');
    const { data, error } = await this.db.client.from('chatbot_conversations').select('*').eq('id', conversationId).or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`).maybeSingle();
    if (error || !data) throw new UnauthorizedException('Phiên chat không hợp lệ hoặc đã hết hạn.');
    const expected = Buffer.from(data.access_token_hash, 'hex');
    const actual = Buffer.from(tokenDigest(accessToken), 'hex');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw new UnauthorizedException('Phiên chat không hợp lệ hoặc đã hết hạn.');
    return data;
  }

  async updateAdvisorContext(id: string, turnToken: string, state: string, slots: Record<string, unknown>) {
    const { data, error } = await this.db.client.from('chatbot_conversations').update({ advisor_state: state, advisor_slots: slots, updated_at: new Date().toISOString() }).eq('id', id).eq('ai_turn_token', turnToken).eq('status', 'AI_ACTIVE').select('id').maybeSingle();
    if (error) throw new BadRequestException('Không thể lưu trạng thái hội thoại.');
    if (!data) throw new ConflictException('Lượt tư vấn đã hết hạn hoặc hội thoại đã đổi trạng thái.');
  }

  async internalConversation(id: string, customerId: string) {
    const { data, error } = await this.db.client.from('chatbot_conversations').select('id,status,advisor_state,advisor_slots,created_at').eq('id', id).eq('customer_id', customerId).or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`).maybeSingle();
    if (error || !data) throw new NotFoundException('Phiên chat không hợp lệ hoặc đã hết hạn.');
    const row: any = data;
    const storedMessages = await this.messages(id);
    const history = storedMessages.filter((item) => item.sender === 'CUSTOMER' || item.sender === 'AI' || item.sender === 'SELLER').map((item) => ({ role: item.sender === 'CUSTOMER' ? 'user' as const : 'assistant' as const, content: item.message })).filter((item) => item.content);
    return { id: row.id, status: row.status as ChatConversationStatus, state: row.advisor_state, slots: row.advisor_slots ?? {}, history: history.slice(-10), messageCount: storedMessages.filter((item) => item.sender === 'CUSTOMER').length };
  }

  async publicPoll(conversation: any, after?: string) {
    const messages = await this.messages(conversation.id, after);
    return { sessionId: conversation.id, status: conversation.status, assignedSellerName: conversation.assigned_seller_id ? await this.sellerName(conversation.assigned_seller_id) : undefined, messages: messages.map(({ id, sender, message, card, created_at }) => ({ id, sender, message, card, createdAt: created_at })) };
  }

  async customerHumanMessage(conversationId: string, message: string) {
    const row = await this.appendIfOpen(conversationId, 'CUSTOMER', message);
    return { sessionId: conversationId, status: row.status, message: '', parsed: { message: '', recommendations: [], quickReplies: [], handoff: { required: true } }, customerMessage: { id: row.id, sender: row.sender, message: row.message, card: row.card, createdAt: row.created_at }, messages: [] };
  }

  async appendAiTurnCustomerMessage(conversationId: string, turnToken: string, message: string) {
    return this.appendIfOpen(conversationId, 'CUSTOMER', message, null, undefined, false, turnToken);
  }

  private async appendIfOpen(id: string, sender: 'CUSTOMER' | 'SELLER', message: string, card: ChatProductCard | null = null, actorId?: string, isAdmin = false, turnToken?: string) {
    const { data, error } = await this.db.client.rpc('append_chatbot_live_message', {
      p_conversation_id: id, p_sender: sender, p_message: message, p_card: card,
      p_actor_id: actorId ?? null, p_is_admin: isAdmin, p_turn_token: turnToken ?? null,
    });
    if (error) throw new BadRequestException('Không thể gửi tin nhắn.');
    if (!data) throw new ConflictException('Cuộc trò chuyện đã thay đổi trạng thái.');
    return data as StoredChatMessage & { status: ChatConversationStatus };
  }

  async beginAiTurn(id: string, turnToken: string) {
    const { data, error } = await this.db.client.rpc('begin_chatbot_ai_turn', { p_conversation_id: id, p_turn_token: turnToken });
    if (error) throw new BadRequestException('Không thể bắt đầu lượt tư vấn lúc này.');
    return data === true;
  }

  async releaseAiTurn(id: string, turnToken: string) {
    const { error } = await this.db.client.rpc('release_chatbot_ai_turn', { p_conversation_id: id, p_turn_token: turnToken });
    if (error) this.logger.warn(`AI turn release failed: ${error.code}`);
  }

  async storeAiReply(id: string, turnToken: string, result: any) {
    const parsed = result?.parsed;
    let payload: any = {
      text: parsed?.message ?? '',
      quickReplies: parsed?.quickReplies ?? [],
      recommendations: parsed?.recommendations ?? [],
      handoff: parsed?.handoff,
    };
    let jsonStr = JSON.stringify(payload);
    if (jsonStr.length > 3900 && payload.recommendations?.length) {
      payload.recommendations = payload.recommendations.map((r: any) => ({
        productModelId: r.productModelId,
        name: r.name,
        slug: r.slug,
        price: r.price,
        fitTier: r.fitTier,
        reason: r.reason,
        highlight: r.highlight,
      }));
      jsonStr = JSON.stringify(payload);
    }
    const firstCard = parsed?.recommendations?.[0] ? {
      productModelId: parsed.recommendations[0].productModelId,
      name: parsed.recommendations[0].name,
      slug: parsed.recommendations[0].slug ?? '',
      price: Number(parsed.recommendations[0].price) || 0,
    } : null;

    const outgoing = [
      { message: jsonStr, card: firstCard },
    ];
    const { data, error } = await this.db.client.rpc('finish_chatbot_ai_turn', {
      p_conversation_id: id,
      p_turn_token: turnToken,
      p_messages: outgoing,
      p_waiting_for_seller: Boolean(parsed?.handoff?.required),
    });
    if (error) throw new BadRequestException('Không thể lưu phản hồi tư vấn.');
    if (!Array.isArray(data)) throw new ConflictException('Lượt tư vấn đã hết hạn hoặc hội thoại đã đổi trạng thái.');
    return data.map((item: any) => ({ id: item.id, sender: item.sender, message: item.message, card: item.card, createdAt: item.created_at }));
  }

  private async sellerName(id: string) {
    const { data } = await this.db.client.from('user_profiles').select('full_name').eq('id', id).maybeSingle();
    return data?.full_name;
  }

  private async appendSystemMessage(id: string, message: string) {
    const { data, error } = await this.db.client.from('chatbot_messages').insert({ conversation_id: id, sender: 'SYSTEM', message: message.slice(0, 4000), card: null }).select('*').single();
    if (error || !data) throw new BadRequestException('Không thể lưu tin nhắn.');
    const { error: updateError } = await this.db.client.from('chatbot_conversations').update({ updated_at: data.created_at }).eq('id', id);
    if (updateError) this.logger.warn(`Conversation timestamp update failed: ${updateError.code}`);
    return data as StoredChatMessage;
  }

  async messages(id: string, after?: string) {
    let query = this.db.client.from('chatbot_messages').select('id,conversation_id,sender,message,card,created_at').eq('conversation_id', id).order('created_at', { ascending: true }).order('id', { ascending: true }).limit(1000);
    if (after && Number.isFinite(Date.parse(after))) query = query.gte('created_at', after);
    const { data, error } = await query;
    if (error) throw new BadRequestException('Không tải được lịch sử chat. Vui lòng kiểm tra kết nối rồi mở lại cuộc trò chuyện.');
    return (data ?? []) as StoredChatMessage[];
  }

  async inbox(userId: string, isAdmin = false) {
    let request = this.db.client.from('chatbot_conversations').select('id,status,assigned_seller_id,created_at,updated_at,expires_at')
      .in('status', ['WAITING_FOR_SELLER', 'HUMAN_ACTIVE']).or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`).order('updated_at', { ascending: false }).limit(200);
    if (!isAdmin) request = request.or(`status.eq.WAITING_FOR_SELLER,and(status.eq.HUMAN_ACTIVE,assigned_seller_id.eq.${userId})`);
    const { data, error } = await request;
    if (error) throw new BadRequestException('Không thể tải hộp thư chat.');
    const rows = data ?? [];
    const ids = rows.map((row: any) => row.id);
    const sellerIds: string[] = [...new Set<string>(rows.map((row: any) => row.assigned_seller_id).filter((id: unknown): id is string => typeof id === 'string'))];
    const sellerNames = new Map<string, string>();
    if (sellerIds.length) {
      const { data: sellers } = await this.db.client.from('user_profiles').select('id,full_name').in('id', sellerIds);
      for (const seller of sellers ?? []) sellerNames.set(seller.id, seller.full_name);
    }
    const previews = new Map<string, StoredChatMessage>();
    if (ids.length) {
      const { data: latestRows } = await this.db.client.from('chatbot_messages').select('id,conversation_id,sender,message,card,created_at').in('conversation_id', ids).order('created_at', { ascending: false }).limit(500);
      for (const message of (latestRows ?? []) as StoredChatMessage[]) if (!previews.has(message.conversation_id)) previews.set(message.conversation_id, message);
    }
    return rows.map((row: any) => ({ id: row.id, status: row.status, assignedSellerId: row.assigned_seller_id, assignedSellerName: sellerNames.get(row.assigned_seller_id), createdAt: row.created_at, updatedAt: row.updated_at, expiresAt: row.expires_at, lastMessage: previews.get(row.id) }));
  }

  async activeProducts(query = '') {
    let request = this.db.client.from('product_models').select('id,name,slug,base_price,brand,category').eq('is_active', true).is('deleted_at', null).order('name').limit(100);
    if (query.trim()) request = request.ilike('name', `%${query.trim().slice(0, 80)}%`);
    const { data, error } = await request;
    if (error) throw new BadRequestException('Không thể tải danh sách sản phẩm.');
    return (data ?? []).map((item: any) => ({ productModelId: item.id, name: item.name, slug: item.slug, price: Number(item.base_price), brand: item.brand, category: item.category }));
  }

  async conversation(id: string, userId?: string, isAdmin = false, after?: string) {
    const { data, error } = await this.db.client.from('chatbot_conversations').select('id,status,assigned_seller_id,created_at,updated_at,expires_at').eq('id', id).or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`).maybeSingle();
    if (error || !data) throw new NotFoundException('Không tìm thấy hội thoại.');
    const row: any = data;
    if (row.status !== 'WAITING_FOR_SELLER' && row.status !== 'HUMAN_ACTIVE') throw new NotFoundException('Không tìm thấy hội thoại.');
    if (row.status === 'HUMAN_ACTIVE' && row.assigned_seller_id !== userId && !isAdmin) throw new NotFoundException('Không tìm thấy hội thoại.');
    return { id: row.id, status: row.status as ChatConversationStatus, assignedSellerId: row.assigned_seller_id, assignedSellerName: row.assigned_seller_id ? await this.sellerName(row.assigned_seller_id) : undefined, createdAt: row.created_at, updatedAt: row.updated_at, expiresAt: row.expires_at, messages: await this.messages(id, after) };
  }

  async claim(id: string, sellerId: string) {
    const { data, error } = await this.db.client.rpc('claim_chatbot_conversation', { p_conversation_id: id, p_seller_id: sellerId });
    if (error) throw new BadRequestException('Không thể nhận hội thoại lúc này.');
    if (data !== true) throw new ConflictException('Hội thoại đã được nhận hoặc không còn chờ hỗ trợ.');
    await this.appendSystemMessage(id, 'Nhân viên tư vấn đã tham gia cuộc trò chuyện.');
    return this.conversation(id, sellerId);
  }

  async sellerReply(id: string, sellerId: string, message: string, isAdmin = false) {
    const payload = JSON.stringify({ text: message });
    return this.appendIfOpen(id, 'SELLER', payload, null, sellerId, isAdmin);
  }

  async sellerProductCard(id: string, sellerId: string, productModelId: string, isAdmin = false) {
    await this.requireSellerOwner(id, sellerId, isAdmin);
    const { data: product, error } = await this.db.client.from('product_models').select('id,name,slug,base_price').eq('id', productModelId).eq('is_active', true).is('deleted_at', null).maybeSingle();
    if (error || !product) throw new BadRequestException('Sản phẩm không còn hoạt động.');
    const card: ChatProductCard = { productModelId: product.id, name: product.name, slug: product.slug, price: Number(product.base_price) };
    const payload = JSON.stringify({ text: '', card });
    return this.appendIfOpen(id, 'SELLER', payload, card, sellerId, isAdmin);
  }

  async returnToAi(id: string, sellerId: string, isAdmin = false) {
    await this.requireSellerOwner(id, sellerId, isAdmin);
    let updateQuery = this.db.client.from('chatbot_conversations')
      .update({ status: 'AI_ACTIVE', assigned_seller_id: null, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('status', 'HUMAN_ACTIVE');
    if (!isAdmin) updateQuery = updateQuery.eq('assigned_seller_id', sellerId);
    const { data, error } = await updateQuery.select('id').maybeSingle();
    if (error) throw new BadRequestException('Không thể trả hội thoại về trợ lý.');
    if (!data) throw new ConflictException('Hội thoại đã thay đổi trạng thái.');
    await this.appendSystemMessage(id, 'Trợ lý AI đã tiếp tục hỗ trợ.');
    return { id, status: 'AI_ACTIVE' as const };
  }

  async close(id: string, sellerId: string, isAdmin = false) {
    await this.requireSellerOwner(id, sellerId, isAdmin);
    let updateQuery = this.db.client.from('chatbot_conversations')
      .update({ status: 'CLOSED', updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('status', 'HUMAN_ACTIVE');
    if (!isAdmin) updateQuery = updateQuery.eq('assigned_seller_id', sellerId);
    const { data, error } = await updateQuery.select('id').maybeSingle();
    if (error) throw new BadRequestException('Không thể đóng hội thoại.');
    if (!data) throw new ConflictException('Hội thoại đã thay đổi trạng thái.');
    await this.appendSystemMessage(id, 'Cuộc trò chuyện đã kết thúc.');
    return { id, status: 'CLOSED' as const };
  }

  private async requireSellerOwner(id: string, sellerId: string, isAdmin = false) {
    const { data, error } = await this.db.client.from('chatbot_conversations').select('id,status,assigned_seller_id').eq('id', id).or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`).maybeSingle();
    if (error || !data) throw new NotFoundException('Không tìm thấy hội thoại.');
    if (data.status !== 'HUMAN_ACTIVE') throw new ConflictException('Hội thoại không còn hoạt động.');
    if (data.status === 'HUMAN_ACTIVE' && data.assigned_seller_id !== sellerId && !isAdmin) throw new UnauthorizedException('Hội thoại này đã được nhận bởi nhân viên khác.');
    return data;
  }

  private async cleanupExpired() {
    const { error } = await this.db.client.rpc('delete_expired_chatbot_conversations');
    if (error) this.logger.warn(`Expired chat cleanup failed: ${error.code}`);
  }
}
