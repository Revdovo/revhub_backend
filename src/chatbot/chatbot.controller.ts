import { Body, Controller, Get, Header, Param, Post, Query, Req, HttpException, HttpStatus, ParseUUIDPipe, ConflictException, Sse } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { IsBoolean, IsOptional, IsString, IsUUID, MaxLength, MinLength, Matches } from 'class-validator';
import type { Request } from 'express';
import { Public } from '../common/auth/public.decorator';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { Roles } from '../common/auth/roles.decorator';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { ChatbotService, sanitizeCustomerReplyText } from './chatbot.service';
import { ChatbotConversationsService } from './chatbot-conversations.service';
import { ChatbotRealtimeService } from './chatbot-realtime.service';

class ChatMessageDto {
  @IsUUID() sessionId!: string;
  @IsString() @MinLength(1) @MaxLength(1200) message!: string;
}
class BindLegacyDto { @IsString() @MinLength(32) @MaxLength(100) accessToken!: string; }

class TestRideRequestDto {
  @IsString() @MinLength(2) @MaxLength(120) name!: string;
  @IsString() @MinLength(8) @MaxLength(32) @Matches(/^[+0-9 ().-]+$/) phone!: string;
  @IsOptional() @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, { message: 'productModelId must be a UUID' }) productModelId?: string;
  @IsOptional() @IsString() @MaxLength(160) preferredShowroom?: string;
  @IsString() @MinLength(3) @MaxLength(160) preferredTimeWindow!: string;
  @IsBoolean() consent!: boolean;
}

function customerSafeText(value: unknown) {
  return sanitizeCustomerReplyText(String(value ?? ''))
    .replace(/\b(search_vehicles|compare_vehicles|get_vehicle_detail|get_budget_range_overview|request_human_handoff)\b/gi, '')
    .replace(/hotline\s*[:\-]?\s*[\d\s-]*/gi, 'nhân viên ngay trong cuộc trò chuyện')
    .replace(/\b1900\s*\d{3,5}\b/g, '')
    .trim();
}

@Controller('chatbot')
export class ChatbotController {
  private readonly perIp = new Map<string, { time: number; count: number }>();
  private readonly idempotent = new Map<string, { until: number; response: Promise<unknown> }>();
  constructor(private readonly chatbot: ChatbotService, private readonly chats: ChatbotConversationsService, private readonly realtime: ChatbotRealtimeService) {}
  @Public() @Get('status') status() { return this.chatbot.status(); }
  @Public() @Post('test-ride-requests') testRideRequest(@Body() body: TestRideRequestDto, @Req() req: Request) {
    this.limit(req);
    if (body.consent !== true) throw new HttpException('Consent is required', HttpStatus.BAD_REQUEST);
    const key = req.header('Idempotency-Key');
    if (!key || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) throw new HttpException('A valid Idempotency-Key is required', HttpStatus.BAD_REQUEST);
    return this.chatbot.createTestRideRequest({ name: body.name, phone: body.phone, productModelId: body.productModelId, preferredShowroom: body.preferredShowroom, preferredTimeWindow: body.preferredTimeWindow, idempotencyKey: key });
  }
  @Roles('CUSTOMER') @Post('sessions') createSession(@Req() req: Request, @CurrentUser() user: RequestPrincipal) { this.limit(req); return this.chatbot.createSession(user.userId); }
  @Roles('CUSTOMER') @Get('conversations') history(@CurrentUser() user: RequestPrincipal) { return this.chats.listForCustomer(user.userId); }
  @Roles('CUSTOMER') @Post('conversations/:id/bind-legacy') bindLegacy(@Param('id', ParseUUIDPipe) id: string, @Body() body: BindLegacyDto, @Req() req: Request, @CurrentUser() user: RequestPrincipal) { this.limit(req); return this.chats.bindLegacyConversation(id, body.accessToken, user.userId); }
  @Roles('CUSTOMER') @Get('messages') poll(@Query('sessionId', ParseUUIDPipe) sessionId: string, @Query('after') after: string | undefined, @CurrentUser() user: RequestPrincipal) {
    return this.chats.customerConversation(sessionId, user.userId, after);
  }
  @Roles('CUSTOMER') @Sse('conversations/:id/events') @Header('Cache-Control', 'no-cache, no-transform') @Header('X-Accel-Buffering', 'no') customerEvents(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: RequestPrincipal) {
    return this.realtime.customerStream(id, user.userId);
  }
  @Roles('CUSTOMER') @Post('messages') message(@Body() body: ChatMessageDto, @Req() req: Request, @CurrentUser() user: RequestPrincipal) {
    this.limit(req);
    const key = req.header('Idempotency-Key');
    if (!key || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) throw new HttpException('A valid Idempotency-Key is required', HttpStatus.BAD_REQUEST);
    const now = Date.now();
    for (const [id, entry] of this.idempotent) if (entry.until < now) this.idempotent.delete(id);
    const id = `${user.userId}:${body.sessionId}:${key}`;
    const prior = this.idempotent.get(id);
    if (prior) return prior.response;
    let userEntryCount = 0;
    const userPrefix = `${user.userId}:`;
    for (const entryKey of this.idempotent.keys()) {
      if (entryKey.startsWith(userPrefix)) userEntryCount++;
    }
    if (userEntryCount >= 30) throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
    while (this.idempotent.size >= 10_000) {
      const oldestKey = this.idempotent.keys().next().value;
      if (!oldestKey) break;
      this.idempotent.delete(oldestKey);
    }
    const response = (async () => {
      const conversation = await this.chats.authorizeCustomerAccount(body.sessionId, user.userId);
      if (conversation.status === 'CLOSED') throw new ConflictException('Cuộc trò chuyện đã kết thúc.');
      if (conversation.status !== 'AI_ACTIVE') return this.chats.customerHumanMessage(body.sessionId, body.message);
      const turnToken = randomUUID();
      if (!await this.chats.beginAiTurn(body.sessionId, turnToken)) throw new ConflictException('Đang xử lý tin nhắn khác. Vui lòng thử lại sau ít giây.');
      let finalized = false;
      try {
        const customerMessage = await this.chats.appendAiTurnCustomerMessage(body.sessionId, turnToken, body.message);
        const result = await this.chatbot.reply(body.sessionId, body.message, req.ip ?? 'unknown', user.userId, turnToken);
        const original = result?.parsed;
        const safeParsed = original ? {
          message: customerSafeText(original.message) || 'Mình đang kết nối bạn với nhân viên hỗ trợ trong cuộc trò chuyện này.',
          recommendations: (original.recommendations ?? [])
            .filter((item: any) => {
              const tier = String(item?.fitTier ?? '').toUpperCase();
              if (!tier || tier === 'UNKNOWN') return false;
              const fit = item?.fitAssessment;
              if (!fit || fit.fitTier === 'UNKNOWN') return false;
              return (
                fit.stopReach?.status !== 'INSUFFICIENT_DATA' &&
                fit.seatedPosture?.status !== 'INSUFFICIENT_DATA' &&
                fit.handling?.status !== 'INSUFFICIENT_DATA'
              );
            })
            .map((item: any) => ({
            ...item,
            reason: customerSafeText(item.reason),
            highlight: customerSafeText(item.highlight),
            fitAssessment: item.fitAssessment ? {
              ...item.fitAssessment,
              stopReach: { ...item.fitAssessment.stopReach, explanation: customerSafeText(item.fitAssessment.stopReach?.explanation) },
              seatedPosture: { ...item.fitAssessment.seatedPosture, explanation: customerSafeText(item.fitAssessment.seatedPosture?.explanation) },
              handling: { ...item.fitAssessment.handling, explanation: customerSafeText(item.fitAssessment.handling?.explanation) },
            } : undefined,
          })),
          quickReplies: (original.quickReplies ?? []).map(customerSafeText).filter((text: string) => text && !/hotline|1900|\b(?:search_vehicles|compare_vehicles|get_vehicle_detail|request_human_handoff)\b/i.test(text)),
          handoff: { required: Boolean(original.handoff?.required) },
        } : undefined;
        const messages = await this.chats.storeAiReply(body.sessionId, turnToken, { ...result, parsed: safeParsed });
        finalized = true;
        const parsed = safeParsed;
        return {
          sessionId: body.sessionId,
          status: parsed?.handoff?.required ? 'WAITING_FOR_SELLER' : 'AI_ACTIVE',
          message: parsed?.message ?? 'Hệ thống đang tạm thời gián đoạn. Tin nhắn của bạn chưa được gửi, vui lòng thử lại sau ít phút.',
          parsed: parsed ? { message: parsed.message, recommendations: parsed.recommendations ?? [], quickReplies: parsed.quickReplies ?? [], handoff: { required: Boolean(parsed.handoff?.required) } } : undefined,
          recommendations: parsed?.recommendations ?? [],
          quickReplies: parsed?.quickReplies ?? [],
          handoff: { required: Boolean(parsed?.handoff?.required) },
          signals: { degraded: Boolean(result?.signals?.degraded) },
          customerMessage: { id: customerMessage.id, sender: customerMessage.sender, message: customerMessage.message, card: customerMessage.card, createdAt: customerMessage.created_at },
          messages,
        };
      } finally {
        if (!finalized) await this.chats.releaseAiTurn(body.sessionId, turnToken);
      }
    })();
    this.idempotent.set(id, { until: now + 300_000, response });
    void response.catch(() => this.idempotent.delete(id));
    return response;
  }
  private limit(req: Request) {
    const key = req.ip ?? 'unknown'; const now = Date.now(); const entry = this.perIp.get(key);
    if (entry && now - entry.time < 60_000) { if (entry.count >= 20) throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS); entry.count++; }
    else {
      if (this.perIp.size >= 5000) for (const [ip, value] of this.perIp) if (now - value.time > 60_000) this.perIp.delete(ip);
      if (this.perIp.size >= 5000) throw new HttpException('Too many clients', HttpStatus.TOO_MANY_REQUESTS);
      this.perIp.set(key, { time: now, count: 1 });
    }
  }
}
