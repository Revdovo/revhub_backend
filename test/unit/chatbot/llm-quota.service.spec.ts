import { ConfigService } from '@nestjs/config';
import { LlmQuotaService } from '../../../src/chatbot/llm-quota.service';

describe('LlmQuotaService', () => {
  const makeQuota = (cap = 3) =>
    new LlmQuotaService({ get: jest.fn((_k: string, def?: number) => cap ?? def) } as unknown as ConfigService);

  it('tracks daily request consumption up to configured cap', () => {
    const quota = makeQuota(2);
    expect(quota.cap()).toBe(2);
    expect(quota.used()).toBe(0);
    expect(quota.consume()).toBe(true);
    expect(quota.consume()).toBe(true);
    expect(quota.consume()).toBe(false);
    expect(quota.used()).toBe(2);
  });

  it('opens 15-minute circuit immediately on auth or model errors', () => {
    const quota = makeQuota(10);
    quota.recordFailure('openrouter', 'auth');
    expect(quota.canCall('openrouter')).toBe(false);

    quota.recordFailure('google', 'model');
    expect(quota.canCall('google')).toBe(false);
  });

  it('locks provider for the current daily window on quota (429) errors', () => {
    const quota = makeQuota(10);
    quota.recordFailure('openrouter', 'quota');
    expect(quota.canCall('openrouter')).toBe(false);
  });

  it('opens short 60s circuit only after 3 temporary/unknown failures within 60s', () => {
    const quota = makeQuota(10);
    quota.recordFailure('openrouter', 'temporary');
    quota.recordFailure('openrouter', 'temporary');
    expect(quota.canCall('openrouter')).toBe(true);

    quota.recordFailure('openrouter', 'temporary');
    expect(quota.canCall('openrouter')).toBe(false);
  });

  it('resets circuit state on recordSuccess', () => {
    const quota = makeQuota(10);
    quota.recordFailure('openrouter', 'auth');
    expect(quota.canCall('openrouter')).toBe(false);
    quota.recordSuccess('openrouter');
    expect(quota.canCall('openrouter')).toBe(true);
  });

  it('clears expired openUntil circuit automatically when checked later', () => {
    const quota = makeQuota(10);
    const nowSpy = jest.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_000_000);
    quota.recordFailure('openrouter', 'temporary');
    quota.recordFailure('openrouter', 'temporary');
    quota.recordFailure('openrouter', 'temporary');
    expect(quota.canCall('openrouter')).toBe(false);

    nowSpy.mockReturnValue(1_000_000 + 61_000);
    expect(quota.canCall('openrouter')).toBe(true);
    nowSpy.mockRestore();
  });
});
