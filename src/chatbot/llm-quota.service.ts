import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class LlmQuotaService {
  private window = '';
  private usedRequests = 0;
  private readonly circuit = new Map<string, { failures: number; failureWindowStart: number; openUntil: number; quotaLockedWindow: string }>();
  constructor(private readonly config: ConfigService) {}
  private rotate() {
    const current = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
    if (current !== this.window) { this.window = current; this.usedRequests = 0; }
  }
  cap() { return this.config.get<number>('LLM_DAILY_REQUEST_CAP', 18); }
  used() { this.rotate(); return this.usedRequests; }
  consume(): boolean {
    this.rotate();
    if (this.usedRequests >= this.cap()) return false;
    this.usedRequests++;
    return true;
  }
  canCall(provider: string): boolean {
    this.rotate();
    const state = this.circuit.get(provider);
    if (!state) return true;
    if (state.quotaLockedWindow === this.window) return false;
    if (state.openUntil > Date.now()) return false;
    if (state.openUntil && state.openUntil <= Date.now()) this.circuit.delete(provider);
    return true;
  }
  recordSuccess(provider: string) { this.circuit.delete(provider); }
  recordFailure(provider: string, kind: string) {
    this.rotate();
    const now = Date.now();
    const state = this.circuit.get(provider) ?? { failures: 0, failureWindowStart: now, openUntil: 0, quotaLockedWindow: '' };
    if (kind === 'quota') state.quotaLockedWindow = this.window;
    else if (kind === 'auth' || kind === 'model') state.openUntil = now + 15 * 60_000;
    else {
      if (now - state.failureWindowStart > 60_000) { state.failures = 0; state.failureWindowStart = now; }
      state.failures++;
      if (state.failures >= 3) state.openUntil = now + 60_000;
    }
    this.circuit.set(provider, state);
  }
}
