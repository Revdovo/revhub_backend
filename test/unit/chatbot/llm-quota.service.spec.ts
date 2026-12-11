import type { ConfigService } from '@nestjs/config';
import { LlmQuotaService } from '../../../src/chatbot/llm-quota.service';

describe('LlmQuotaService', () => {
  const createService = (dailyCap = 2) => {
    const config = {
      get: jest.fn((key: string, fallback: unknown) => (key === 'LLM_DAILY_REQUEST_CAP' ? dailyCap : fallback)),
    } as unknown as ConfigService;
    return new LlmQuotaService(config);
  };

  it('enforces daily request cap and tracks used count', () => {
    // Arrange
    const service = createService(2);

    // Act & Assert
    expect(service.cap()).toBe(2);
    expect(service.used()).toBe(0);
    expect(service.consume()).toBe(true);
    expect(service.consume()).toBe(true);
    expect(service.consume()).toBe(false);
    expect(service.used()).toBe(2);
  });

  it('opens circuit breaker on quota, auth/model, or 3 consecutive upstream failures and resets on success', () => {
    // Arrange
    const service = createService(10);

    // Act & Assert: 3 transient failures trip circuit
    expect(service.canCall('openrouter')).toBe(true);
    service.recordFailure('openrouter', 'upstream');
    service.recordFailure('openrouter', 'upstream');
    expect(service.canCall('openrouter')).toBe(true);
    service.recordFailure('openrouter', 'upstream');
    expect(service.canCall('openrouter')).toBe(false);

    // Recovery on success
    service.recordSuccess('openrouter');
    expect(service.canCall('openrouter')).toBe(true);

    // Auth failure opens immediately
    service.recordFailure('google', 'auth');
    expect(service.canCall('google')).toBe(false);

    // Quota failure locks for current day window
    service.recordFailure('proxy', 'quota');
    expect(service.canCall('proxy')).toBe(false);
  });
});
