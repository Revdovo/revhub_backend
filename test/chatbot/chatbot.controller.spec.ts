import { ChatbotController } from '../../src/chatbot/chatbot.controller';
import type { ChatbotService } from '../../src/chatbot/chatbot.service';

describe('ChatbotController idempotency', () => {
  it('reuses the first response for a duplicate session/IP/key tuple', async () => {
    const reply = jest.fn(async () => ({ message: 'static response', parsed: { message: 'static response', recommendations: [], quickReplies: [], handoff: { required: false } }, signals: {} }));
    const service = { reply, validateSlots: jest.fn() } as unknown as ChatbotService;
    const chats = { authorizeCustomerAccount: jest.fn(async () => ({ status: 'AI_ACTIVE' })), beginAiTurn: jest.fn(async () => true), appendAiTurnCustomerMessage: jest.fn(async () => ({})), storeAiReply: jest.fn(async () => []) } as never;
    const realtime = {} as never;
    const controller = new ChatbotController(service, chats, realtime);
    const key = 'd2bcb993-f2a4-4a92-9d4d-34070a9e4bce';
    const request = { ip: '127.0.0.1', header: () => key } as never;
    const body = { sessionId: 'd2bcb993-f2a4-4a92-9d4d-34070a9e4bce', message: 'xe máy' } as never;
    const user = { userId: 'customer-a', role: 'CUSTOMER' } as never;
    const first = await controller.message(body, request, user);
    const second = await controller.message(body, request, user);
    expect(second).toEqual(first);
    expect(reply).toHaveBeenCalledTimes(1);
  });
});
