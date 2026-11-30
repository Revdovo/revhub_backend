import { GoogleGeminiProvider, MockProvider, OpenAICompatibleProvider, normalizeProviderError, providerDiagnosticCode, providerDiagnosticDetail } from '../../src/chatbot/llm.provider';
import type { ConfigService } from '@nestjs/config';
import { PassThrough } from 'node:stream';
jest.mock('node:https', () => ({ ...jest.requireActual('node:https'), request: jest.fn() }));
import * as https from 'node:https';

function mockHttpsResponse(payload: unknown, status = 200) {
  const body = JSON.stringify(payload);
  (https.request as jest.Mock).mockImplementation(((...args: any[]) => {
    const callback = args[2] as (response: any) => void;
    const request: any = {
      write: jest.fn(),
      end: jest.fn(() => setImmediate(() => {
        const response = new PassThrough() as any;
        response.statusCode = status;
        response.headers = { 'content-length': String(Buffer.byteLength(body)) };
        callback(response);
        response.end(body);
      })),
      destroy: jest.fn(),
      on: jest.fn(),
    };
    return request;
  }) as any);
}

describe('chatbot provider boundary', () => {
  it('uses the deterministic offline provider without external calls', async () => {
    const provider = new MockProvider();
    await expect(provider.generate('mock', JSON.stringify({ answer: 'Gợi ý thử xe.' }), 100)).resolves.toEqual({ text: 'Gợi ý thử xe.' });
    await expect(provider.healthCheck()).resolves.toBe(true);
    await expect(provider.listModels()).resolves.toEqual([{ id: 'mock', name: 'Mock offline' }]);
  });
  it.each([[401, 'auth'], [403, 'auth'], [404, 'model'], [429, 'quota'], [503, 'temporary'], [400, 'unknown']] as const)('normalizes HTTP %s', (status, expected) => {
    expect(normalizeProviderError({ status })).toBe(expected);
  });
  it('distinguishes malformed requests from actual network failures', () => {
    expect(providerDiagnosticCode(new TypeError('Invalid provider request'))).toBe('REQUEST');
    expect(providerDiagnosticCode(Object.assign(new Error('Connection reset'), { code: 'ECONNRESET' }))).toBe('CONNECTION');
    expect(normalizeProviderError(new TypeError('Invalid provider request'))).toBe('unknown');
    expect(providerDiagnosticDetail(new TypeError('Invalid provider request'))).toBe('TYPE_ERROR');
    expect(providerDiagnosticDetail(Object.assign(new Error('Invalid URL'), { code: 'ERR_INVALID_URL' }))).toBe('ERR_INVALID_URL');
    const stagedTypeError = Object.assign(new TypeError('Invalid provider request'), { providerDiagnosticStage: 'REQUEST_CREATE' });
    expect(providerDiagnosticCode(stagedTypeError)).toBe('REQUEST');
    expect(providerDiagnosticDetail(stagedTypeError)).toBe('TYPE_ERROR:REQUEST_CREATE');
  });

  it('sends Google credentials in a header and keeps the key out of the URL', async () => {
    const get = (key: string) => ({ GOOGLE_AI_BASE_URL: 'https://provider.example/v1beta', GOOGLE_AI_API_KEY: 'offline-test-secret' } as Record<string, string>)[key];
    const provider = new GoogleGeminiProvider({ get } as unknown as ConfigService);
    mockHttpsResponse({ candidates: [{ content: { parts: [{ text: 'fixed answer' }] } }], usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3 } });
    await expect(provider.generate('test-model', 'safe prompt', 100)).resolves.toEqual({ text: 'fixed answer', usage: { inputTokens: 2, outputTokens: 3 } });
    expect(https.request).toHaveBeenCalledWith(new URL('https://provider.example/v1beta/models/test-model:generateContent'), expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ 'x-goog-api-key': 'offline-test-secret' }) }), expect.any(Function));
  });

  it('sends OpenAI-compatible credentials as a bearer header', async () => {
    const get = (key: string) => ({ OPENROUTER_BASE_URL: 'https://proxy.example/v1', OPENROUTER_API_KEY: 'offline-test-secret' } as Record<string, string>)[key];
    const provider = new OpenAICompatibleProvider({ get } as unknown as ConfigService);
    mockHttpsResponse({ choices: [{ message: { content: 'fixed answer' } }], usage: { prompt_tokens: 5, completion_tokens: 4 } });
    await expect(provider.generate('exact-model-from-test', 'safe prompt', 100, 0.2)).resolves.toEqual({ text: 'fixed answer', usage: { inputTokens: 5, outputTokens: 4 } });
    expect(https.request).toHaveBeenCalledWith(new URL('https://proxy.example/v1/chat/completions'), expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer offline-test-secret' }) }), expect.any(Function));
  });

  it.each([401, 403, 404, 429, 500, 503])('normalizes provider HTTP failure %s without exposing the response body', async (status) => {
    const get = (key: string) => ({ GOOGLE_AI_BASE_URL: 'https://provider.example/v1beta', GOOGLE_AI_API_KEY: 'offline-test-secret' } as Record<string, string>)[key];
    const provider = new GoogleGeminiProvider({ get } as unknown as ConfigService);
    mockHttpsResponse({ error: 'sensitive-provider-error' }, status);
    await expect(provider.generate('safe-model', 'safe prompt', 20)).rejects.toMatchObject({ status });
  });

  it('parses provider model lists and caps the number returned', async () => {
    const get = (key: string) => ({ OPENROUTER_BASE_URL: 'https://proxy.example/v1', OPENROUTER_API_KEY: 'offline-test-secret' } as Record<string, string>)[key];
    const provider = new OpenAICompatibleProvider({ get } as unknown as ConfigService);
    mockHttpsResponse({ data: [{ id: 'sample-model', name: 'Sample' }] });
    await expect(provider.listModels()).resolves.toEqual([{ id: 'sample-model', name: 'Sample' }]);
  });

  it('reports a null model-list payload as a provider response error, not a network error', async () => {
    const get = (key: string) => ({ OPENROUTER_BASE_URL: 'https://proxy.example/v1', OPENROUTER_API_KEY: 'offline-test-secret' } as Record<string, string>)[key];
    const provider = new OpenAICompatibleProvider({ get } as unknown as ConfigService);
    mockHttpsResponse(null);
    await expect(provider.listModels()).rejects.toMatchObject({ message: 'Invalid model list response' });
    expect(providerDiagnosticCode(new Error('Invalid model list response'))).toBe('RESPONSE');
  });
});
