import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ChatbotController } from '../../src/chatbot/chatbot.controller';
import { ChatbotConversationsService } from '../../src/chatbot/chatbot-conversations.service';
import { ChatbotRealtimeService } from '../../src/chatbot/chatbot-realtime.service';
import { ChatbotService } from '../../src/chatbot/chatbot.service';
import { AuthGuard } from '../../src/common/auth/auth.guard';
import { RolesGuard } from '../../src/common/auth/roles.guard';
import { ApiExceptionFilter } from '../../src/common/errors/api-exception.filter';
import { SupabaseService } from '../../src/common/supabase/supabase.service';

describe('Backend Integration: Chatbot & Test-Ride HTTP Pipeline', () => {
  let app: INestApplication;
  const customerId = '11111111-1111-4111-8111-111111111111';
  const sessionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const idempotencyKey = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  const mockChatbotService = {
    status: jest.fn().mockResolvedValue({ enabled: true, provider: 'openrouter', configured: true }),
    createSession: jest.fn().mockResolvedValue({ sessionId }),
    createTestRideRequest: jest.fn().mockResolvedValue({ id: 'tr-1', status: 'PENDING' }),
    reply: jest.fn().mockResolvedValue({
      parsed: {
        message: '<thinking>internal</thinking>Chào bạn! Mình gợi ý <message>Honda Vision 2025</message> gọi hotline 1900 8888.',
        recommendations: [
          {
            id: 'm-vision',
            name: 'Honda Vision 2025',
            reason: '<tag>Phù hợp chiều cao 1m65</tag>',
            highlight: 'Nhẹ 96 kg',
          },
        ],
      },
      provider: 'openrouter',
    }),
  };

  const mockChatsService = {
    authorizeCustomerAccount: jest.fn().mockResolvedValue({ id: sessionId, status: 'AI_ACTIVE' }),
    beginAiTurn: jest.fn().mockResolvedValue(true),
    appendAiTurnCustomerMessage: jest.fn().mockResolvedValue({
      id: 'msg-user-1',
      sender: 'CUSTOMER',
      message: 'Tư vấn giúp mình xe tay ga cao 1m65',
      card: null,
      created_at: '2026-05-01T00:00:00Z',
    }),
    storeAiReply: jest.fn().mockResolvedValue([{ id: 'msg-ai-1', sender: 'AI' }]),
    releaseAiTurn: jest.fn().mockResolvedValue(undefined),
    listForCustomer: jest.fn().mockResolvedValue([]),
  };

  const mockRealtimeService = {
    customerStream: jest.fn(),
  };

  beforeAll(async () => {
    const mockSupabase = {
      client: {
        auth: {
          getUser: jest.fn(async (token: string) =>
            token === 'customer-jwt'
              ? { data: { user: { id: customerId } }, error: null }
              : { data: { user: null }, error: { message: 'invalid' } },
          ),
        },
        from: jest.fn(() => ({
          select: () => ({
            eq: () => ({
              is: () => ({
                maybeSingle: async () => ({ data: { role: 'CUSTOMER' }, error: null }),
              }),
            }),
          }),
        })),
      },
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [ChatbotController],
      providers: [
        { provide: SupabaseService, useValue: mockSupabase },
        { provide: ChatbotService, useValue: mockChatbotService },
        { provide: ChatbotConversationsService, useValue: mockChatsService },
        { provide: ChatbotRealtimeService, useValue: mockRealtimeService },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: APP_FILTER, useClass: ApiExceptionFilter },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('exposes public /api/chatbot/status without authentication', async () => {
    // Act
    const res = await request(app.getHttpServer()).get('/api/chatbot/status');

    // Assert
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enabled: true, provider: 'openrouter', configured: true });
  });

  it('enforces consent=true and UUIDv4 Idempotency-Key on /api/chatbot/test-ride-requests', async () => {
    // Act: missing consent
    const noConsent = await request(app.getHttpServer())
      .post('/api/chatbot/test-ride-requests')
      .set('Idempotency-Key', idempotencyKey)
      .send({
        name: 'Nguyễn An',
        phone: '0901234567',
        preferredTimeWindow: 'Sáng thứ 7',
        consent: false,
      });

    // Act: valid request
    const valid = await request(app.getHttpServer())
      .post('/api/chatbot/test-ride-requests')
      .set('Idempotency-Key', idempotencyKey)
      .send({
        name: 'Nguyễn An',
        phone: '0901234567',
        preferredTimeWindow: 'Sáng thứ 7',
        consent: true,
      });

    // Assert
    expect(noConsent.status).toBe(400);
    expect(valid.status).toBe(201);
    expect(valid.body).toEqual({ id: 'tr-1', status: 'PENDING' });
  });

  it('sanitizes residual XML/thinking tags and raw hotlines in /api/chatbot/messages response', async () => {
    // Act
    const res = await request(app.getHttpServer())
      .post('/api/chatbot/messages')
      .set('Authorization', 'Bearer customer-jwt')
      .set('Idempotency-Key', idempotencyKey)
      .send({ sessionId, message: 'Tư vấn giúp mình xe tay ga cao 1m65' });

    // Assert
    expect(res.status).toBe(201);
    const replyText = res.body.parsed?.message as string;
    expect(replyText).toContain('Honda Vision 2025');
    expect(replyText).not.toContain('<thinking>');
    expect(replyText).not.toContain('<message>');
    expect(replyText).not.toContain('1900 8888');
    expect(res.body.parsed?.recommendations?.[0]?.reason).toBe('Phù hợp chiều cao 1m65');
  });
});
