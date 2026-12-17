import { ConfigService } from '@nestjs/config';
import {
  MockProvider,
  OpenAICompatibleProvider,
  isRetryableProviderError,
  normalizeProviderError,
  parseRetryDelayMs,
  providerDiagnosticCode,
  providerDiagnosticDetail,
} from '../../../src/chatbot/llm.provider';

describe('LLM Provider Diagnostics, Retries & MockProvider', () => {
  describe('normalizeProviderError & providerDiagnosticCode', () => {
    it.each([
      [{ status: 401 }, 'auth', 'AUTH'],
      [{ status: 403 }, 'auth', 'AUTH'],
      [{ status: 404 }, 'model', 'ENDPOINT'],
      [{ status: 429 }, 'quota', 'QUOTA'],
      [{ status: 503 }, 'temporary', 'UPSTREAM'],
      [{ name: 'AbortError' }, 'temporary', 'UPSTREAM'],
      [{ cause: { code: 'ENOTFOUND' } }, 'temporary', 'DNS'],
      [{ cause: { code: 'CERT_HAS_EXPIRED' } }, 'temporary', 'TLS'],
      [{ cause: { code: 'ECONNREFUSED' } }, 'temporary', 'CONNECTION'],
    ])('classifies %j as kind=%s, diagnostic=%s', (err, expectedKind, expectedCode) => {
      expect(normalizeProviderError(err)).toBe(expectedKind);
      expect(providerDiagnosticCode(err)).toBe(expectedCode);
    });

    it('extracts blocked/unknown kinds and diagnostic detail with stage', () => {
      const err = Object.assign(new TypeError('bad json'), { providerDiagnosticStage: 'RESPONSE_JSON' });
      const dnsErr = Object.assign(new Error('dns'), { cause: { code: 'ENOTFOUND' }, providerDiagnosticStage: 'TRANSPORT' });

      expect(normalizeProviderError({ blocked: true })).toBe('blocked');
      expect(normalizeProviderError({})).toBe('unknown');
      expect(providerDiagnosticCode(err)).toBe('RESPONSE');
      expect(providerDiagnosticDetail(err)).toBe('TYPE_ERROR:RESPONSE_JSON');
      expect(providerDiagnosticDetail(dnsErr)).toBe('ENOTFOUND:TRANSPORT');
    });
  });

  describe('parseRetryDelayMs & isRetryableProviderError', () => {
    it('parses retry delay from Retry-After header, seconds body, and ms body', () => {
      expect(parseRetryDelayMs('', '5')).toBe(5000);
      expect(parseRetryDelayMs('[LiteRouter] Rate limit exceeded (7 seconds between messages)')).toBe(7500);
      expect(parseRetryDelayMs('Please wait 1200 ms')).toBe(1200);
      expect(parseRetryDelayMs('Unknown error')).toBeUndefined();
    });

    it('classifies rateLimited 403 as temporary instead of auth', () => {
      expect(normalizeProviderError({ status: 403, rateLimited: true })).toBe('temporary');
      expect(normalizeProviderError({ status: 403 })).toBe('auth');
    });

    it('identifies retryable vs non-retryable provider errors', () => {
      expect(isRetryableProviderError({ status: 403, rateLimited: true })).toBe(true);
      expect(isRetryableProviderError({ emptyCompletion: true })).toBe(true);
      expect(isRetryableProviderError({ status: 429 })).toBe(true);
      expect(isRetryableProviderError({ status: 503 })).toBe(true);
      expect(isRetryableProviderError({ cause: { code: 'ETIMEDOUT' } })).toBe(true);
      expect(isRetryableProviderError({ status: 401 })).toBe(false);
      expect(isRetryableProviderError({ status: 403 })).toBe(false);
      expect(isRetryableProviderError({ status: 404 })).toBe(false);
    });
  });

  describe('OpenAICompatibleProvider retries & error payloads', () => {
    const createProvider = () => {
      const config = {
        get: (key: string) => {
          if (key === 'OPENROUTER_BASE_URL') return 'https://openrouter.example/v1';
          if (key === 'OPENROUTER_API_KEY') return 'sk-test-key';
          return undefined;
        },
      } as unknown as ConfigService;
      const provider = new OpenAICompatibleProvider(config);
      jest.spyOn(provider as unknown as { sleep: (ms: number) => Promise<void> }, 'sleep').mockResolvedValue(undefined);
      return provider;
    };

    it('retries automatically on 403 rateLimited and empty completions', async () => {
      const provider = createProvider();
      const requestSpy = jest
        .spyOn(provider as unknown as { requestJson: (...args: unknown[]) => Promise<unknown> }, 'requestJson')
        .mockRejectedValueOnce(Object.assign(new Error('LiteRouter cooldown'), { status: 403, rateLimited: true, retryAfterMs: 7500 }))
        .mockResolvedValueOnce({ choices: [{ message: { content: '   ' } }] })
        .mockResolvedValueOnce({ choices: [{ message: { content: 'OK reply' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } });

      const result = await provider.generate('deepseek-v4-flash:free', 'hello', 300, 0.3);
      expect(requestSpy).toHaveBeenCalledTimes(3);
      expect(result.text).toBe('OK reply');
      expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 5 });
    });

    it('retries on HTTP 200 error payload and does not retry on 401 auth errors', async () => {
      const provider = createProvider();
      const requestSpy = jest
        .spyOn(provider as unknown as { requestJson: (...args: unknown[]) => Promise<unknown> }, 'requestJson')
        .mockResolvedValueOnce({ error: { message: 'Rate limit exceeded (7 seconds between messages)', code: 403 } })
        .mockResolvedValueOnce({ choices: [{ message: { content: 'Recovered' } }] });

      const recovered = await provider.generate('deepseek-v4-flash:free', 'hello', 300);
      expect(requestSpy).toHaveBeenCalledTimes(2);
      expect(recovered.text).toBe('Recovered');

      requestSpy.mockClear();
      requestSpy.mockRejectedValueOnce(Object.assign(new Error('Unauthorized'), { status: 401 }));
      await expect(provider.generate('deepseek-v4-flash:free', 'hello', 300)).rejects.toMatchObject({ status: 401 });
      expect(requestSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('MockProvider', () => {
    it('returns deterministic XML for thinking prompts and responder prompts', async () => {
      const provider = new MockProvider();
      const jsonEcho = await provider.generate('mock', JSON.stringify({ answer: 'Direct JSON reply' }), 200);
      const thinkSearch = await provider.generate('mock', 'Bạn là Thinking Model. Chiều cao người lái: 170 cm', 400);
      const thinkCompare = await provider.generate('mock', 'Bạn là Thinking Model. So sánh Vision và Janus', 400);
      const thinkHandoff = await provider.generate('mock', 'Bạn là Thinking Model. Tôi muốn gặp nhân viên', 400);
      const responder = await provider.generate('mock', 'TRẠNG THÁI HIỆN TẠI: NEEDS_DISCOVERY', 400);

      expect(jsonEcho.text).toBe('Direct JSON reply');
      expect(thinkSearch.text).toContain('<targetState>RECOMMENDING</targetState>');
      expect(thinkCompare.text).toContain('<selectedTool>compare_vehicles</selectedTool>');
      expect(thinkHandoff.text).toContain('<targetState>HANDOFF</targetState>');
      expect(responder.text).toContain('<state>NEEDS_DISCOVERY</state>');
      await expect(provider.listModels()).resolves.toEqual([{ id: 'mock', name: 'Mock offline' }]);
      await expect(provider.healthCheck()).resolves.toBe(true);
    });
  });
});
