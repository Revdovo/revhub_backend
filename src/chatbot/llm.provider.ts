import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { request as httpsRequest, Agent } from 'node:https';

export type ProviderErrorKind = 'auth' | 'model' | 'quota' | 'temporary' | 'blocked' | 'unknown';
export type ProviderDiagnosticCode = 'AUTH' | 'ENDPOINT' | 'QUOTA' | 'UPSTREAM' | 'DNS' | 'TLS' | 'CONNECTION' | 'NETWORK' | 'REQUEST' | 'RESPONSE';
export interface LlmResult { text: string; usage?: { inputTokens?: number; outputTokens?: number } }
type ProviderDiagnosticStage = 'URL' | 'REQUEST_BUILD' | 'REQUEST_CREATE' | 'TRANSPORT' | 'RESPONSE_STREAM' | 'RESPONSE_JSON' | 'MODEL_RESPONSE' | 'COMPLETION_RESPONSE';
export interface LlmProvider {
  readonly name: string;
  generate(model: string, prompt: string, maxTokens: number, temperature?: number): Promise<LlmResult>;
  listModels(): Promise<Array<{ id: string; name: string }>>;
  healthCheck(): Promise<boolean>;
}

type ProviderRequest = { url: string; headers: Record<string, string>; body: unknown };
type ModelsRequest = { url: string; headers: Record<string, string> };

// Giới hạn cho việc phân trang danh sách mô hình.
const MODELS_MAX_PAGES = 20;
const MODELS_MAX_BYTES_PER_PAGE = 4 * 1024 * 1024;

function errorCodes(error: unknown): Set<string> {
  const codes = new Set<string>();
  let current = error as { cause?: unknown; code?: unknown } | null;
  for (let depth = 0; current && depth < 5; depth++) {
    if (typeof current.code === 'string') codes.add(current.code);
    current = current.cause && typeof current.cause === 'object' ? current.cause as { cause?: unknown; code?: unknown } : null;
  }
  return codes;
}

function withDiagnosticStage(error: unknown, stage: ProviderDiagnosticStage): Error {
  const result = error instanceof Error ? error : new Error('Provider request failed');
  Object.assign(result, { providerDiagnosticStage: stage });
  return result;
}

// Tạo Agent cho request tới nhà cung cấp AI.
// - Mặc định: kết nối trực tiếp (bỏ qua proxy môi trường).
// - Nếu có HTTPS_PROXY / https_proxy: đi qua proxy đó (cần Node >= 24.5 hoặc >= 22.21 để hỗ trợ `proxyEnv`).
//   Với Node cũ hơn, hãy dùng gói `https-proxy-agent` thay thế.
function createAgent(): Agent {
  const hasProxy = Boolean(process.env.HTTPS_PROXY || process.env.https_proxy);
  const options: Record<string, unknown> = { keepAlive: false };
  if (hasProxy) options.proxyEnv = process.env;
  return new Agent(options as any);
}

export function parseRetryDelayMs(body: string, retryAfterHeader?: string): number | undefined {
  if (retryAfterHeader) {
    const headerSeconds = Number(retryAfterHeader.trim());
    if (Number.isFinite(headerSeconds) && headerSeconds > 0) {
      return Math.ceil(headerSeconds * 1000);
    }
  }
  const secMatch = body.match(/(\d+(?:\.\d+)?)\s*(?:seconds?|giây|s\b)/i);
  if (secMatch) {
    const seconds = Number(secMatch[1]);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.ceil(seconds * 1000) + 500;
    }
  }
  const msMatch = body.match(/(\d+)\s*ms\b/i);
  if (msMatch) {
    const ms = Number(msMatch[1]);
    if (Number.isFinite(ms) && ms > 0) {
      return ms;
    }
  }
  return undefined;
}

export function isRetryableProviderError(error: unknown): boolean {
  if ((error as { emptyCompletion?: boolean })?.emptyCompletion) return true;
  if ((error as { rateLimited?: boolean })?.rateLimited) return true;
  const kind = normalizeProviderError(error);
  return kind === 'temporary' || kind === 'quota';
}

export function normalizeProviderError(error: unknown): ProviderErrorKind {
  const status = (error as { status?: number })?.status;
  const name = (error as { name?: string })?.name;
  const codes = errorCodes(error);
  if ((error as { rateLimited?: boolean })?.rateLimited) return 'temporary';
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'model';
  if (status === 429) return 'quota';
  if (status === 408 || (status && status >= 500) || name === 'TimeoutError' || name === 'AbortError' || [...codes].some((code) => /^(?:EAI_|ENOTFOUND|ENODATA|ECONN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|CERT_|SELF_SIGNED|UNABLE_TO_VERIFY|DEPTH_ZERO|ERR_TLS_|ERR_SSL_)/.test(code))) return 'temporary';
  if ((error as { blocked?: boolean })?.blocked) return 'blocked';
  return 'unknown';
}

export function providerDiagnosticCode(error: unknown): ProviderDiagnosticCode {
  const status = (error as { status?: number })?.status;
  const name = (error as { name?: string })?.name;
  const causeCodes = errorCodes(error);
  const stage = (error as { providerDiagnosticStage?: ProviderDiagnosticStage })?.providerDiagnosticStage;
  if (status === 401 || status === 403) return 'AUTH';
  if (status === 404) return 'ENDPOINT';
  if (status === 429) return 'QUOTA';
  if (status === 408 || (status && status >= 500) || name === 'TimeoutError' || name === 'AbortError') return 'UPSTREAM';
  if ([...causeCodes].some((code) => ['ERR_INVALID_ARG_TYPE', 'ERR_INVALID_CHAR', 'ERR_INVALID_URL'].includes(code))) return 'REQUEST';
  if (['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL', 'ENODATA'].some((code) => causeCodes.has(code))) return 'DNS';
  if (['CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID', 'ERR_SSL_WRONG_VERSION_NUMBER'].some((code) => causeCodes.has(code))) return 'TLS';
  if (['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE'].some((code) => causeCodes.has(code))) return 'CONNECTION';
  if (name === 'TypeError') return stage === 'MODEL_RESPONSE' || stage === 'COMPLETION_RESPONSE' || stage === 'RESPONSE_JSON' ? 'RESPONSE' : 'REQUEST';
  return 'RESPONSE';
}

export function providerDiagnosticDetail(error: unknown): string | undefined {
  const knownCodes = [
    'ERR_INVALID_ARG_TYPE', 'ERR_INVALID_CHAR', 'ERR_INVALID_URL',
    'ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL', 'ENODATA',
    'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE',
    'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN',
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID', 'ERR_SSL_WRONG_VERSION_NUMBER',
  ];
  const codes = errorCodes(error);
  const code = knownCodes.find((item) => codes.has(item));
  const stage = (error as { providerDiagnosticStage?: ProviderDiagnosticStage })?.providerDiagnosticStage;
  if (code) return stage ? `${code}:${stage}` : code;
  if ((error as { name?: string })?.name === 'TypeError') return stage ? `TYPE_ERROR:${stage}` : 'TYPE_ERROR';
  return stage;
}

@Injectable()
export class MockProvider implements LlmProvider {
  readonly name = 'mock';
  async generate(_model: string, prompt: string, _maxTokens: number): Promise<LlmResult> {
    try {
      const data = JSON.parse(prompt) as { answer?: string };
      if (data && typeof data.answer === 'string') return { text: data.answer };
    } catch {
      // Prompt is plain text / system prompt
    }
    // If prompt is for thinking model
    if (prompt.includes('Bạn là Thinking Model')) {
      let selectedTool = 'search_vehicles';
      let params = '{"budgetMaxVnd": 40000000, "category": "ALL"}';
      let intent = 'SEARCH_VEHICLES';

      if (/gặp nhân viên|người thật|tư vấn viên|hotline|trả góp|lãi suất/i.test(prompt)) {
        selectedTool = 'request_human_handoff';
        params = '{"reason": "Khách hàng yêu cầu hỗ trợ trực tiếp"}';
        intent = 'REQUEST_HUMAN_HANDOFF';
      } else if (/so sánh/i.test(prompt)) {
        selectedTool = 'compare_vehicles';
        params = '{"vehicleNames": ["Honda Vision", "Yamaha Janus"]}';
        intent = 'COMPARE_VEHICLES';
      }

      const hasHeight = /Chiều cao người lái:\s*\d{2,3}\s*cm/.test(prompt) || /cao 1[m.]\d{1,2}|1[4-9]\d\s*cm/i.test(prompt);
      const isOther = /xe khác|dòng xe khác/i.test(prompt);
      const targetState = intent === 'REQUEST_HUMAN_HANDOFF'
        ? 'HANDOFF'
        : intent === 'COMPARE_VEHICLES'
          ? 'COMPARING'
          : (hasHeight || isOther)
            ? 'RECOMMENDING'
            : 'NEEDS_DISCOVERY';

      return {
        text: `<thinking>
  <intent>${intent}</intent>
  <safetyCheck>PASSED</safetyCheck>
  <targetState>${targetState}</targetState>
  <reasoning>Khách hàng muốn tìm hiểu về các dòng xe máy phù hợp. Hệ thống lựa chọn công cụ ${selectedTool} để truy vấn dữ liệu thực tế.</reasoning>
  <selectedTool>${selectedTool}</selectedTool>
  <toolParameters>${params}</toolParameters>
</thinking>`,
      };
    }

    let state = 'RECOMMENDING';
    const stateMatch = /<state>([A-Z_]+)<\/state>|TRẠNG THÁI HIỆN TẠI:\s*([A-Z_]+)/.exec(prompt);
    if (stateMatch) state = stateMatch[1] || stateMatch[2];

    let thought = 'Đã phân tích nhu cầu và tra cứu danh mục xe thực tế của RevHub.';
    const thoughtMatch = /LẬP LUẬN TỪ THINKING MODEL:\s*([^\n]+)|Lập luận:\s*([^\n]+)/.exec(prompt);
    if (thoughtMatch) thought = (thoughtMatch[1] || thoughtMatch[2]).trim();

    const isHandoff = state === 'HANDOFF';
    let messageText = 'Chào bạn! Dựa trên nhu cầu tìm xe của bạn, mình đã tra cứu các dòng xe thực tế tại đại lý RevHub. Bạn nên ghé showroom gần nhất để ngồi thử thực tế và trải nghiệm tư thế lái.';
    if (isHandoff) {
      messageText = 'Mình đã ghi nhận nhu cầu của bạn và kết nối tới Chuyên viên tư vấn showroom RevHub.';
    } else if (state === 'GREETING') {
      messageText = 'Chào bạn! Mình là Trợ lý AI của RevHub, sẵn sàng giúp bạn tìm chiếc xe ưng ý nhất theo nhu cầu, chiều cao và ngân sách.';
    } else if (state === 'NEEDS_DISCOVERY') {
      messageText = 'Để tư vấn mẫu xe vừa vặn nhất với vóc dáng và đảm bảo chống chân an toàn, bạn cho mình biết chiều cao của bạn khoảng bao nhiêu nhé? Bạn có ưu tiên cốp xe rộng hoặc phanh ABS không?';
    }

    return {
      text: `<response>
  <state>${state}</state>
  <status>${isHandoff ? 'HANDOFF' : 'NORMAL'}</status>
  <thought>${thought}</thought>
  <message>${messageText}</message>
  <recommendations></recommendations>
  <quickReplies>
    <reply>${isHandoff ? 'Tiếp tục cuộc trò chuyện' : state === 'NEEDS_DISCOVERY' ? 'Cao dưới 1m60' : 'Đi làm hằng ngày'}</reply>
    <reply>${isHandoff ? 'Xem showroom gần nhất' : state === 'NEEDS_DISCOVERY' ? 'Cao 1m60 - 1m70' : 'Dưới 40 triệu'}</reply>
    <reply>${state === 'NEEDS_DISCOVERY' ? 'Cần cốp rộng & ABS' : 'Gặp chuyên viên tư vấn'}</reply>
  </quickReplies>
  <handoff>
    <required>${isHandoff ? 'true' : 'false'}</required>
    <reason>${isHandoff ? thought : ''}</reason>
    <contactHotline>1900 8888</contactHotline>
  </handoff>
</response>`,
    };
  }
  async listModels() { return [{ id: 'mock', name: 'Mock offline' }]; }
  async healthCheck() { return true; }
}

abstract class HttpProvider implements LlmProvider {
  abstract readonly name: string;
  constructor(protected readonly config: ConfigService) {}
  protected abstract request(model: string, prompt: string, maxTokens: number, temperature?: number): ProviderRequest;
  protected abstract parse(payload: any): LlmResult;
  protected abstract modelsRequest(pageToken?: string): ModelsRequest;
  protected modelId(item: any) { return item.name ?? item.id ?? ''; }
  // Nhà cung cấp có phân trang ghi đè hàm này để trả về token của trang kế tiếp.
  protected nextPageToken(_json: any): string | undefined { return undefined; }
  // Cho phép lọc bớt mô hình không dùng được (ví dụ: embedding).
  protected acceptModel(_item: any): boolean { return true; }
  private requestJson(url: string, headers: Record<string, string>, timeoutMs: number, maximumBytes: number, body?: unknown): Promise<any> {
    let target: URL;
    try { target = new URL(url); }
    catch (error) { throw withDiagnosticStage(error, 'URL'); }
    if (target.protocol !== 'https:') return Promise.reject(new Error('Provider endpoint must use HTTPS'));
    return new Promise((resolve, reject) => {
      // Agent tường minh để request AI đi trực tiếp, hoặc đi qua HTTPS_PROXY nếu được cấu hình.
      // OPENROUTER_BASE_URL / GOOGLE_AI_BASE_URL là endpoint AI, không phải proxy egress.
      const agent = createAgent();
      let settled = false;
      const finish = (error?: Error, value?: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        agent.destroy();
        if (error) reject(error); else resolve(value);
      };
      const timer = setTimeout(() => {
        const error = Object.assign(new Error('Provider request timed out'), { code: 'ETIMEDOUT' });
        request.destroy(error);
      }, timeoutMs);
      let request: ReturnType<typeof httpsRequest>;
      try {
        request = httpsRequest(target, {
          method: body === undefined ? 'GET' : 'POST',
          headers: { Accept: 'application/json', ...headers },
          agent,
        }, (response) => {
        const status = response.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          const errChunks: Buffer[] = [];
          let errTotal = 0;
          response.on('data', (chunk: Buffer) => {
            if (errTotal < 4096) {
              errChunks.push(chunk);
              errTotal += chunk.length;
            }
          });
          response.on('end', () => {
            const bodyText = Buffer.concat(errChunks).toString('utf8').slice(0, 4096);
            const retryAfterHeader = typeof response.headers?.['retry-after'] === 'string'
              ? response.headers['retry-after']
              : undefined;
            const isRateLimitText =
              status === 429 ||
              (status === 403 && /rate\s*limit|too\s*many\s*requests|between\s*messages|cooldown|quota/i.test(bodyText));
            const retryAfterMs = isRateLimitText
              ? (parseRetryDelayMs(bodyText, retryAfterHeader) ?? (status === 403 ? 7500 : undefined))
              : undefined;
            const message = bodyText
              ? `Provider request failed (${status}): ${bodyText.slice(0, 300)}`
              : 'Provider request failed';
            finish(
              Object.assign(new Error(message), {
                status,
                ...(isRateLimitText ? { rateLimited: true } : {}),
                ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
              }),
            );
          });
          response.on('error', (error) => finish(error));
          return;
        }
        response.on('error', (error) => finish(withDiagnosticStage(error, 'RESPONSE_STREAM')));
        const contentLength = Number(response.headers['content-length']);
        if (Number.isFinite(contentLength) && contentLength > maximumBytes) {
          response.destroy(Object.assign(new Error('Provider response too large'), { code: 'RESPONSE_TOO_LARGE' }));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maximumBytes) {
            response.destroy(Object.assign(new Error('Provider response too large'), { code: 'RESPONSE_TOO_LARGE' }));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => {
          try { finish(undefined, JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
          catch (error) { finish(withDiagnosticStage(new Error('Provider returned invalid JSON', { cause: error }), 'RESPONSE_JSON')); }
        });
        });
      } catch (error) {
        finish(withDiagnosticStage(error, 'REQUEST_CREATE'));
        return;
      }
      request.on('error', (error) => finish(withDiagnosticStage(error, 'TRANSPORT')));
      if (body !== undefined) request.write(JSON.stringify(body));
      request.end();
    });
  }
  protected sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  protected async beforeGenerate(): Promise<void> {}

  protected onGenerateFinished(): void {}

  async generate(model: string, prompt: string, maxTokens: number, temperature?: number): Promise<LlmResult> {
    let request: ProviderRequest;
    try { request = this.request(model, prompt, maxTokens, temperature); }
    catch (error) { throw withDiagnosticStage(error, 'REQUEST_BUILD'); }

    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      await this.beforeGenerate();
      try {
        const payload = await this.requestJson(request.url, request.headers, 12000, 256 * 1024, request.body);
        try { return this.parse(payload); }
        catch (error) { throw withDiagnosticStage(error, 'COMPLETION_RESPONSE'); }
      } catch (error) {
        if (attempt < maxAttempts && isRetryableProviderError(error)) {
          const retryAfterMs = (error as { retryAfterMs?: number })?.retryAfterMs;
          const delayMs =
            typeof retryAfterMs === 'number' && retryAfterMs > 0
              ? Math.min(retryAfterMs, 3000)
              : attempt * 1000;
          await this.sleep(delayMs);
          continue;
        }
        throw error;
      } finally {
        this.onGenerateFinished();
      }
    }
    throw new Error('Provider request failed after retries');
  }
  async listModels() {
    const all: Array<{ id: string; name: string }> = [];
    const seen = new Set<string>();
    let pageToken: string | undefined;
    for (let page = 0; page < MODELS_MAX_PAGES; page++) {
      let request: ModelsRequest;
      try { request = this.modelsRequest(pageToken); }
      catch (error) {
        throw withDiagnosticStage(error, 'REQUEST_BUILD');
      }
      const json = await this.requestJson(request.url, request.headers, 10000, MODELS_MAX_BYTES_PER_PAGE) as any;
      try {
        if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('Invalid model list response');
        const rows = json.models ?? json.data;
        if (!Array.isArray(rows) || rows.some((item: unknown) => !item || typeof item !== 'object' || Array.isArray(item))) throw new Error('Invalid model list response');
        for (const item of rows as any[]) {
          if (!this.acceptModel(item)) continue;
          const id = String(this.modelId(item));
          if (!id || seen.has(id)) continue;
          seen.add(id);
          all.push({ id, name: String(item.displayName ?? item.name ?? item.id ?? '') });
        }
      } catch (error) {
        throw withDiagnosticStage(error, 'MODEL_RESPONSE');
      }
      pageToken = this.nextPageToken(json);
      if (!pageToken) break;
    }
    return all;
  }
  async healthCheck() { try { await this.listModels(); return true; } catch { return false; } }
}

@Injectable()
export class GoogleGeminiProvider extends HttpProvider {
  readonly name = 'google';
  // Explicit constructor so Nest can inject ConfigService (the abstract base class has no decorator).
  constructor(@Inject(ConfigService) config: ConfigService) { super(config); }
  // Google trả về "models/gemini-..."; bỏ tiền tố để khớp với generate().
  protected modelId(item: any) { return String(item.name ?? '').replace(/^models\//, ''); }
  // Chỉ giữ mô hình dùng được với generateContent (bỏ embedding, aqa, ...).
  protected acceptModel(item: any) {
    return !Array.isArray(item.supportedGenerationMethods) || item.supportedGenerationMethods.includes('generateContent');
  }
  protected nextPageToken(json: any) {
    return typeof json.nextPageToken === 'string' && json.nextPageToken ? json.nextPageToken : undefined;
  }
  protected request(model: string, prompt: string, maxTokens: number, temperature?: number): ProviderRequest {
    const base = this.config.get<string>('GOOGLE_AI_BASE_URL')!.replace(/\/$/, '');
    const modelPath = model.replace(/^models\//, '');
    return { url: `${base}/models/${encodeURIComponent(modelPath)}:generateContent`, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.config.get<string>('GOOGLE_AI_API_KEY')! }, body: { contents: [{ parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: maxTokens, ...(temperature === undefined ? {} : { temperature }) } } };
  }
  protected parse(payload: any): LlmResult {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Invalid Google AI response');
    return { text: String(payload.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? '').join('') ?? ''), usage: { inputTokens: payload.usageMetadata?.promptTokenCount, outputTokens: payload.usageMetadata?.candidatesTokenCount } };
  }
  protected modelsRequest(pageToken?: string): ModelsRequest {
    const base = this.config.get<string>('GOOGLE_AI_BASE_URL')!.replace(/\/$/, '');
    const query = `pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    return { url: `${base}/models?${query}`, headers: { 'x-goog-api-key': this.config.get<string>('GOOGLE_AI_API_KEY')! } };
  }
}

@Injectable()
export class OpenAICompatibleProvider extends HttpProvider {
  readonly name = 'openrouter';
  private static lastCallAt = 0;
  private static readonly COOLDOWN_MS = 7500;
  // Explicit constructor so Nest can inject ConfigService (the abstract base class has no decorator).
  constructor(@Inject(ConfigService) config: ConfigService) { super(config); }
  protected override async beforeGenerate(): Promise<void> {
    const elapsed = Date.now() - OpenAICompatibleProvider.lastCallAt;
    if (OpenAICompatibleProvider.lastCallAt > 0 && elapsed < OpenAICompatibleProvider.COOLDOWN_MS) {
      await this.sleep(OpenAICompatibleProvider.COOLDOWN_MS - elapsed);
    }
  }
  protected override onGenerateFinished(): void {
    OpenAICompatibleProvider.lastCallAt = Date.now();
  }
  protected modelId(item: any) { return item.id ?? item.name ?? ''; }
  protected request(model: string, prompt: string, maxTokens: number, temperature?: number): ProviderRequest {
    const base = this.config.get<string>('OPENROUTER_BASE_URL')!.replace(/\/$/, '');
    return {
      url: `${base}/chat/completions`,
      headers: {
        Authorization: `Bearer ${this.config.get<string>('OPENROUTER_API_KEY')!}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://revhub.vn',
        'X-Title': 'RevHub AI Advisor',
      },
      body: { model, messages: [{ role: 'user', content: prompt }], max_tokens: maxTokens, ...(temperature === undefined ? {} : { temperature }) },
    };
  }
  protected parse(payload: any): LlmResult {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Invalid OpenAI-compatible response');
    if (payload.error) {
      const errMsg = typeof payload.error === 'string'
        ? payload.error
        : payload.error?.message || 'OpenRouter returned an error payload';
      const code = typeof payload.error?.code === 'number' ? payload.error.code : 502;
      const rateLimited = /rate\s*limit|between\s*messages|too\s*many\s*requests|cooldown|quota/i.test(
        typeof payload.error === 'string' ? payload.error : JSON.stringify(payload.error),
      );
      throw Object.assign(new Error(errMsg), {
        status: code,
        ...(rateLimited ? { rateLimited: true, retryAfterMs: parseRetryDelayMs(errMsg) ?? 7500 } : {}),
      });
    }
    const text = String(payload.choices?.[0]?.message?.content ?? '').trim();
    if (!text) {
      throw Object.assign(new Error('OpenRouter returned empty completion'), { emptyCompletion: true });
    }
    return { text, usage: { inputTokens: payload.usage?.prompt_tokens, outputTokens: payload.usage?.completion_tokens } };
  }
  protected modelsRequest(): ModelsRequest { const base = this.config.get<string>('OPENROUTER_BASE_URL')!.replace(/\/$/, ''); return { url: `${base}/models`, headers: { Authorization: `Bearer ${this.config.get<string>('OPENROUTER_API_KEY')!}` } }; }
}

export function configuredProvider(name: string, providers: { mock: LlmProvider; google: LlmProvider; openrouter: LlmProvider }, config: ConfigService): LlmProvider | null {
  if (name === 'mock') return providers.mock;
  if (name === 'google' && config.get<string>('GOOGLE_AI_BASE_URL') && config.get<string>('GOOGLE_AI_API_KEY')) return providers.google;
  if (name === 'openrouter' && config.get<string>('OPENROUTER_BASE_URL') && config.get<string>('OPENROUTER_API_KEY')) return providers.openrouter;
  return null;
}
