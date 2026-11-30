import { LlmQuotaService } from '../../src/chatbot/llm-quota.service';

describe('LlmQuotaService', () => {
  it('counts failed-call reservations and refuses calls beyond the cap', () => {
    const quota = new LlmQuotaService({ get: () => 2 } as never);
    expect(quota.used()).toBe(0);
    expect(quota.consume()).toBe(true);
    expect(quota.consume()).toBe(true);
    expect(quota.consume()).toBe(false);
    expect(quota.used()).toBe(2);
  });
  it('opens a provider circuit after repeated transient failures and locks quota errors for the day', () => {
    const quota = new LlmQuotaService({ get: () => 18 } as never);
    expect(quota.canCall('transient-provider')).toBe(true);
    quota.recordFailure('transient-provider', 'temporary');
    quota.recordFailure('transient-provider', 'temporary');
    quota.recordFailure('transient-provider', 'temporary');
    expect(quota.canCall('transient-provider')).toBe(false);
    quota.recordFailure('quota-provider', 'quota');
    expect(quota.canCall('quota-provider')).toBe(false);
  });
});
