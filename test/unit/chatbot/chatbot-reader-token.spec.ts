import { inspectChatbotReaderToken } from '../../../src/chatbot/chatbot-reader-token';

const makeJwt = (payload: Record<string, unknown>) => {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.signature_part`;
};

describe('chatbot-reader-token', () => {
  const now = 1_700_000_000_000;

  it.each([undefined, '', '   '])('returns missing for %j', (tok) => {
    expect(inspectChatbotReaderToken(tok, now)).toBe('missing');
  });

  it.each(['abc', 'a.b', 'a.b.c.d', 'a.!.c'])('returns malformed for %s', (tok) => {
    expect(inspectChatbotReaderToken(tok, now)).toBe('malformed');
  });

  it('returns malformed when payload is invalid JSON', () => {
    const badBody = Buffer.from('{not-json').toString('base64url');
    expect(inspectChatbotReaderToken(`hdr.${badBody}.sig`, now)).toBe('malformed');
  });

  it('returns wrong-role when JWT role is not revhub_chatbot_reader', () => {
    const token = makeJwt({ role: 'anon', exp: Math.floor(now / 1000) + 3600 });
    expect(inspectChatbotReaderToken(token, now)).toBe('wrong-role');
  });

  it('returns expired when exp is missing or in the past', () => {
    expect(inspectChatbotReaderToken(makeJwt({ role: 'revhub_chatbot_reader' }), now)).toBe('expired');
    expect(inspectChatbotReaderToken(makeJwt({ role: 'revhub_chatbot_reader', exp: Math.floor(now / 1000) - 10 }), now)).toBe('expired');
  });

  it('returns null when role and exp are valid', () => {
    const token = makeJwt({ role: 'revhub_chatbot_reader', exp: Math.floor(now / 1000) + 3600 });
    expect(inspectChatbotReaderToken(token, now)).toBeNull();
  });
});
