import { inspectChatbotReaderToken } from '../../src/chatbot/chatbot-reader-token';

function token(claims: Record<string, unknown>) {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `header.${payload}.signature`;
}

describe('chatbot reader token configuration', () => {
  it('distinguishes missing and malformed tokens without requiring a network call', () => {
    expect(inspectChatbotReaderToken(undefined)).toBe('missing');
    expect(inspectChatbotReaderToken('not-a-jwt')).toBe('malformed');
  });

  it('requires the reader role and a future expiry', () => {
    const now = 1_800_000_000_000;
    expect(inspectChatbotReaderToken(token({ role: 'authenticated', exp: now / 1000 + 60 }), now)).toBe('wrong-role');
    expect(inspectChatbotReaderToken(token({ role: 'revhub_chatbot_reader', exp: now / 1000 - 1 }), now)).toBe('expired');
    expect(inspectChatbotReaderToken(token({ role: 'revhub_chatbot_reader', exp: now / 1000 + 60 }), now)).toBeNull();
  });
});
