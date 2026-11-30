export type ChatbotReaderTokenIssue = 'missing' | 'malformed' | 'wrong-role' | 'expired';

export function inspectChatbotReaderToken(token: string | undefined, now = Date.now()): ChatbotReaderTokenIssue | null {
  const value = token?.trim() ?? '';
  if (!value) return 'missing';

  const parts = value.split('.');
  if (parts.length !== 3 || parts.some((part) => !part || !/^[A-Za-z0-9_-]+$/.test(part))) return 'malformed';

  try {
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { role?: unknown; exp?: unknown };
    if (!claims || typeof claims !== 'object') return 'malformed';
    if (claims.role !== 'revhub_chatbot_reader') return 'wrong-role';
    if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || claims.exp * 1000 <= now) return 'expired';
    return null;
  } catch {
    return 'malformed';
  }
}
