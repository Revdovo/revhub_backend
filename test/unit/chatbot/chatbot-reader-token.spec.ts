import { inspectChatbotReaderToken } from '../../../src/chatbot/chatbot-reader-token';

describe('Chatbot Reader Token Inspector (inspectChatbotReaderToken)', () => {
  const makeJwt = (payload: Record<string, unknown>) => {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${header}.${body}.signature_part`;
  };

  it('returns null for a valid non-expired revhub_chatbot_reader JWT', () => {
    // Arrange
    const now = Date.UTC(2026, 0, 1);
    const token = makeJwt({ role: 'revhub_chatbot_reader', exp: Math.floor(now / 1000) + 3600 });

    // Act & Assert
    expect(inspectChatbotReaderToken(token, now)).toBeNull();
  });

  it('detects missing, malformed, wrong-role, and expired tokens', () => {
    // Arrange
    const now = Date.UTC(2026, 0, 1);
    const wrongRole = makeJwt({ role: 'service_role', exp: Math.floor(now / 1000) + 3600 });
    const expired = makeJwt({ role: 'revhub_chatbot_reader', exp: Math.floor(now / 1000) - 10 });

    // Act & Assert
    expect(inspectChatbotReaderToken(undefined, now)).toBe('missing');
    expect(inspectChatbotReaderToken('   ', now)).toBe('missing');
    expect(inspectChatbotReaderToken('not-a-jwt', now)).toBe('malformed');
    expect(inspectChatbotReaderToken('a.!!!.c', now)).toBe('malformed');
    expect(inspectChatbotReaderToken(wrongRole, now)).toBe('wrong-role');
    expect(inspectChatbotReaderToken(expired, now)).toBe('expired');
  });
});
