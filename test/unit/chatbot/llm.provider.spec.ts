import {
  MockProvider,
  normalizeProviderError,
  providerDiagnosticCode,
  providerDiagnosticDetail,
} from '../../../src/chatbot/llm.provider';

describe('LLM Provider Diagnostics & MockProvider', () => {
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
      // Arrange & Act & Assert
      expect(normalizeProviderError(err)).toBe(expectedKind);
      expect(providerDiagnosticCode(err)).toBe(expectedCode);
    });

    it('extracts blocked/unknown kinds and diagnostic detail with stage', () => {
      // Arrange
      const err = Object.assign(new TypeError('bad json'), { providerDiagnosticStage: 'RESPONSE_JSON' });
      const dnsErr = Object.assign(new Error('dns'), { cause: { code: 'ENOTFOUND' }, providerDiagnosticStage: 'TRANSPORT' });

      // Act & Assert
      expect(normalizeProviderError({ blocked: true })).toBe('blocked');
      expect(normalizeProviderError({})).toBe('unknown');
      expect(providerDiagnosticCode(err)).toBe('RESPONSE');
      expect(providerDiagnosticDetail(err)).toBe('TYPE_ERROR:RESPONSE_JSON');
      expect(providerDiagnosticDetail(dnsErr)).toBe('ENOTFOUND:TRANSPORT');
    });
  });

  describe('MockProvider', () => {
    it('returns deterministic XML for thinking prompts (search, compare, handoff) and responder prompts', async () => {
      // Arrange
      const provider = new MockProvider();

      // Act
      const jsonEcho = await provider.generate('mock', JSON.stringify({ answer: 'Direct JSON reply' }), 200);
      const thinkSearch = await provider.generate('mock', 'Bạn là Thinking Model. Chiều cao người lái: 170 cm', 400);
      const thinkCompare = await provider.generate('mock', 'Bạn là Thinking Model. So sánh Vision và Janus', 400);
      const thinkHandoff = await provider.generate('mock', 'Bạn là Thinking Model. Tôi muốn gặp nhân viên', 400);
      const responder = await provider.generate('mock', 'TRẠNG THÁI HIỆN TẠI: NEEDS_DISCOVERY', 400);
      const models = await provider.listModels();
      const healthy = await provider.healthCheck();

      // Assert
      expect(jsonEcho.text).toBe('Direct JSON reply');
      expect(thinkSearch.text).toContain('<targetState>RECOMMENDING</targetState>');
      expect(thinkCompare.text).toContain('<selectedTool>compare_vehicles</selectedTool>');
      expect(thinkHandoff.text).toContain('<targetState>HANDOFF</targetState>');
      expect(responder.text).toContain('<state>NEEDS_DISCOVERY</state>');
      expect(models).toEqual([{ id: 'mock', name: 'Mock offline' }]);
      expect(healthy).toBe(true);
    });
  });
});
