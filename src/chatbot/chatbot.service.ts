import { Injectable, BadRequestException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { SupabaseService } from '../common/supabase/supabase.service';
import { configuredProvider, normalizeProviderError, MockProvider, GoogleGeminiProvider, OpenAICompatibleProvider, type LlmProvider } from './llm.provider';
import { LlmQuotaService } from './llm-quota.service';
import { inspectChatbotReaderToken, type ChatbotReaderTokenIssue } from './chatbot-reader-token';
import { ChatbotToolsService } from './chatbot-tools.service';
import { ChatbotThinkingService, extractSlotsFromText, type ThinkingResult } from './chatbot-thinking.service';
import { rankVehicleFits, type VehicleFitAssessment, type RiderUseCase } from './ergonomic-fit';
import { ChatbotConversationsService } from './chatbot-conversations.service';

export type ChatState = 'GREETING' | 'NEEDS_DISCOVERY' | 'RECOMMENDING' | 'COMPARING' | 'HANDOFF' | 'OUT_OF_SCOPE';
export type ChatStatus = 'NORMAL' | 'HANDOFF' | 'OUT_OF_SCOPE' | 'SPAM';

export interface ChatRecommendation {
  productModelId: string;
  slug: string;
  name: string;
  brand?: string;
  category?: string;
  price?: number;
  fitTier: string;
  fitAssessment?: VehicleFitAssessment;
  confidence?: string;
  reasonCodes: string[];
  reason?: string;
  highlight?: string;
}

export interface ChatHandoff {
  required: boolean;
  reason?: string;
  contactHotline?: string;
  contactAction?: string;
}

export interface ChatbotXmlPayload {
  state: ChatState;
  status: ChatStatus;
  thought?: string;
  message: string;
  recommendations: ChatRecommendation[];
  quickReplies: string[];
  handoff: ChatHandoff;
}

type Model = {
  id: string;
  slug: string;
  name: string;
  name_en?: string;
  brand: string;
  category: string;
  base_price: number;
  specs: Record<string, unknown>;
  highlight_reason?: string;
};

type Session = {
  startedAt: number;
  messages: number;
  ip: string;
  state: ChatState;
  slots: Record<string, unknown>;
  lastMessage?: string;
  repeatCount?: number;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
};

function sessionUseCase(session?: Session): RiderUseCase {
  const value = session?.slots?.useCase;
  return value === 'CITY' || value === 'LONG_RIDE' ? value : 'MIXED';
}

function missingAdvisorSlots(slots: Record<string, unknown>) {
  const missing: string[] = [];
  if (typeof slots.userHeightCm !== 'number' || slots.userHeightCm < 130 || slots.userHeightCm > 210) missing.push('height');
  if (!['CITY', 'LONG_RIDE', 'MIXED'].includes(String(slots.useCase))) missing.push('useCase');
  if (typeof slots.budgetMaxVnd !== 'number' || slots.budgetMaxVnd <= 0) missing.push('budget');
  if (!['TRUNK', 'ABS', 'NONE'].includes(String(slots.featurePreference)) && slots.trunkPreference !== true && slots.absPreference !== true) missing.push('features');
  return missing;
}

const DEFAULT_HOTLINE = '1900 8888';
const OFF_SCOPE_MESSAGE = 'RevHub AI chuyên tư vấn lựa chọn xe máy, thông số kỹ thuật và so sánh xe. Với các vấn đề về đơn hàng, thanh toán, bảo hành hoặc tài khoản cá nhân, bạn vui lòng liên hệ trực tiếp với bộ phận chăm sóc khách hàng của đại lý.';

function escapeXml(unsafe: string): string {
  return String(unsafe || '').replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case '\'': return '&apos;';
      case '"': return '&quot;';
      default: return c;
    }
  });
}

function unescapeXml(safe: string): string {
  return String(safe || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, '\'')
    .replace(/&amp;/g, '&');
}

export function formatXmlResponse(data: ChatbotXmlPayload): string {
  const recsXml = (data.recommendations || []).map((r) => `    <item>
      <id>${escapeXml(r.productModelId)}</id>
      <name>${escapeXml(r.name)}</name>
      <slug>${escapeXml(r.slug)}</slug>
      <price>${r.price ? Number(r.price) : 0}</price>
      <fitTier>${escapeXml(r.fitTier || 'UNKNOWN')}</fitTier>
      <reason>${escapeXml(r.reason || (r.reasonCodes || []).join(', '))}</reason>
      <highlight>${escapeXml(r.highlight || '')}</highlight>
      <fitAssessment>${escapeXml(JSON.stringify(r.fitAssessment || null))}</fitAssessment>
    </item>`).join('\n');

  const repliesXml = (data.quickReplies || []).map((q) => `    <reply>${escapeXml(q)}</reply>`).join('\n');

  return `<response>
  <state>${escapeXml(data.state)}</state>
  <status>${escapeXml(data.status)}</status>
  <thought>${escapeXml(data.thought || '')}</thought>
  <message>${escapeXml(data.message)}</message>
  <recommendations>
${recsXml}
  </recommendations>
  <quickReplies>
${repliesXml}
  </quickReplies>
  <handoff>
    <required>${data.handoff?.required ? 'true' : 'false'}</required>
    <reason>${escapeXml(data.handoff?.reason || '')}</reason>
    <contactHotline>${escapeXml(data.handoff?.contactHotline || DEFAULT_HOTLINE)}</contactHotline>
  </handoff>
</response>`;
}

export function parseXmlResponse(xml: string): ChatbotXmlPayload | null {
  if (!xml || typeof xml !== 'string') return null;

  // 1. Strip DeepSeek reasoning blocks <think>...</think>
  let clean = xml.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

  // 2. Strip Markdown code fences if model wrapped in ```xml ... ``` or ``` ... ```
  clean = clean.replace(/^```(?:xml|html)?\s*/i, '').replace(/\s*```$/i, '').trim();

  if (!/<response(?:\s[^>]*)?>[\s\S]*<\/response>/i.test(clean)) return null;

  const extractTag = (tag: string, src: string): string => {
    const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(src);
    return match ? unescapeXml(match[1].trim()) : '';
  };

  const rawState = extractTag('state', clean).toUpperCase();
  const validStates: ChatState[] = ['GREETING', 'NEEDS_DISCOVERY', 'RECOMMENDING', 'COMPARING', 'HANDOFF', 'OUT_OF_SCOPE'];
  const state: ChatState = validStates.includes(rawState as ChatState) ? (rawState as ChatState) : 'RECOMMENDING';

  const rawStatus = extractTag('status', clean).toUpperCase();
  const validStatuses: ChatStatus[] = ['NORMAL', 'HANDOFF', 'OUT_OF_SCOPE', 'SPAM'];
  const status: ChatStatus = validStatuses.includes(rawStatus as ChatStatus) ? (rawStatus as ChatStatus) : 'NORMAL';

  const thought = extractTag('thought', clean);
  let message = extractTag('message', clean);

  // If message tag is missing, try to find content between tags or fallback to cleaned text
  if (!message) {
    const fallbackMsg = clean
      .replace(/<state>[\s\S]*?<\/state>/gi, '')
      .replace(/<status>[\s\S]*?<\/status>/gi, '')
      .replace(/<thought>[\s\S]*?<\/thought>/gi, '')
      .replace(/<recommendations>[\s\S]*?<\/recommendations>/gi, '')
      .replace(/<quickReplies>[\s\S]*?<\/quickReplies>/gi, '')
      .replace(/<handoff>[\s\S]*?<\/handoff>/gi, '')
      .replace(/<\/?response[^>]*>/gi, '')
      .trim();
    if (fallbackMsg.length > 5) {
      message = fallbackMsg;
    }
  }

  if (!message) return null;

  const recommendations: ChatRecommendation[] = [];
  const recMatch = /<recommendations>([\s\S]*?)<\/recommendations>/i.exec(clean);
  if (recMatch) {
    const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
    let m;
    while ((m = itemRegex.exec(recMatch[1])) !== null) {
      const itemBlock = m[1];
      const id = extractTag('id', itemBlock);
      const name = extractTag('name', itemBlock);
      const slug = extractTag('slug', itemBlock);
      const price = Number(extractTag('price', itemBlock)) || undefined;
      const fitTier = extractTag('fitTier', itemBlock) || 'UNKNOWN';
      const reason = extractTag('reason', itemBlock);
      const highlight = extractTag('highlight', itemBlock);
      let fitAssessment: VehicleFitAssessment | undefined;
      try { fitAssessment = JSON.parse(extractTag('fitAssessment', itemBlock)) || undefined; } catch { fitAssessment = undefined; }
      if (name) {
        recommendations.push({
          productModelId: id,
          slug,
          name,
          price,
          fitTier,
          reasonCodes: reason ? [reason] : [],
          reason,
          highlight,
          fitAssessment,
        });
      }
    }
  }

  const quickReplies: string[] = [];
  const repliesMatch = /<quickReplies>([\s\S]*?)<\/quickReplies>/i.exec(clean);
  if (repliesMatch) {
    const replyRegex = /<(?:reply|quickReply)>([\s\S]*?)<\/(?:reply|quickReply)>/gi;
    let r;
    while ((r = replyRegex.exec(repliesMatch[1])) !== null) {
      const text = unescapeXml(r[1].trim());
      if (text) quickReplies.push(text);
    }
  }

  const handoffBlock = extractTag('handoff', clean);
  const handoffRequired = extractTag('required', handoffBlock).toLowerCase() === 'true';
  const handoffReason = extractTag('reason', handoffBlock);
  const handoffHotline = extractTag('contactHotline', handoffBlock) || DEFAULT_HOTLINE;

  return {
    state,
    status,
    thought,
    message,
    recommendations,
    quickReplies: quickReplies.length ? quickReplies : ['Xem chi tiết xe', 'Ngồi thử showroom', 'Tư vấn trả góp', 'Xem thêm mẫu khác'],
    handoff: {
      required: handoffRequired,
      reason: handoffReason,
      contactHotline: handoffHotline,
    },
  };
}

@Injectable()
export class ChatbotService {
  private readonly catalog: SupabaseClient;
  private readonly settingsReader: SupabaseClient;
  private runtimeCache?: { until: number; value: any };
  private runtimeIssue: ChatbotReaderTokenIssue | 'reader-unavailable' | 'not-initialized' | null = null;
  private providers: { mock: LlmProvider; google: LlmProvider; openrouter: LlmProvider };

  constructor(
    private readonly config: ConfigService,
    private readonly quota: LlmQuotaService,
    private readonly toolsService: ChatbotToolsService,
    private readonly thinkingService: ChatbotThinkingService,
    private readonly conversations: ChatbotConversationsService,
    mock: MockProvider,
    google: GoogleGeminiProvider,
    openrouter: OpenAICompatibleProvider,
    @Optional() private readonly supabase?: SupabaseService,
  ) {
    this.catalog = createClient(config.getOrThrow('SUPABASE_URL'), config.getOrThrow('SUPABASE_ANON_KEY'), {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    this.settingsReader = createClient(config.getOrThrow('SUPABASE_URL'), config.getOrThrow('SUPABASE_ANON_KEY'), {
      auth: { autoRefreshToken: false, persistSession: false },
      global: {
        headers: config.get<string>('CHAT_DB_ROLE_JWT')
          ? { Authorization: `Bearer ${config.get<string>('CHAT_DB_ROLE_JWT')}` }
          : {},
      },
    });
    this.providers = { mock, google, openrouter };
  }

  async status() {
    const runtime = await this.getRuntime();
    const providerName = runtime?.provider ?? this.config.get<string>('LLM_PROVIDER') ?? 'mock';
    const provider = configuredProvider(providerName, this.providers, this.config);
    const model = runtime?.model_id ?? (providerName === 'mock' ? 'mock' : this.config.get<string>('LLM_DEFAULT_MODEL') ?? '');
    const enabled = runtime?.enabled === true && this.config.get<boolean>('CHATBOT_ENABLED') !== false;
    return {
      enabled,
      configured: Boolean(runtime && provider && model),
      message: !runtime
        ? this.runtimeStatusMessage()
        : !enabled
          ? 'Trợ lý chưa được bật. Bạn vẫn có thể xem danh mục xe.'
          : !provider || !model
            ? 'Trợ lý đang chờ cấu hình nhà cung cấp.'
            : undefined,
    };
  }

  async createTestRideRequest(input: { name: string; phone: string; productModelId?: string; preferredShowroom?: string; preferredTimeWindow: string; idempotencyKey: string }) {
    const client = this.supabase?.client ?? this.catalog;
    const { data, error } = await client.rpc('create_test_ride_request', {
      p_name: input.name,
      p_phone: input.phone,
      p_product_model_id: input.productModelId ?? null,
      p_showroom: input.preferredShowroom ?? null,
      p_time_window: input.preferredTimeWindow,
      p_consent: true,
      p_idempotency_key: input.idempotencyKey,
    });
    if (error) throw new BadRequestException('Không thể ghi nhận yêu cầu lúc này. Vui lòng thử lại.');
    const row = Array.isArray(data) ? data[0] : data;
    return { requestId: row?.request_id, status: 'PENDING' as const };
  }

  async createSession(customerId: string) {
    const session = await this.conversations.createForCustomer(customerId);
    return session;
  }

  async reply(sessionId: string, rawMessage: string, clientIp = '', customerId = '', turnToken = '') {
    const runtime = await this.getRuntime();
    if (this.config.get<boolean>('CHATBOT_ENABLED') === false || !runtime || runtime.enabled !== true) {
      const fallbackPayload: ChatbotXmlPayload = {
        state: 'GREETING',
        status: 'NORMAL',
        message: 'Trợ lý tư vấn hiện chưa sẵn sàng. Bạn vẫn có thể xem danh mục xe hoặc liên hệ đại lý.',
        recommendations: [],
        quickReplies: ['Xem danh mục xe', 'Liên hệ đại lý'],
        handoff: { required: false },
      };
      const xml = formatXmlResponse(fallbackPayload);
      return {
        message: xml,
        xml,
        state: fallbackPayload.state,
        status: fallbackPayload.status,
        parsed: fallbackPayload,
        recommendations: [],
        quickReplies: fallbackPayload.quickReplies,
        handoff: fallbackPayload.handoff,
        signals: { degraded: true, locked: true },
      };
    }

    const authorized = await this.conversations.authorizeCustomerAccount(sessionId, customerId);
    const stored = await this.conversations.internalConversation(sessionId, customerId);
    if (stored.status === 'HUMAN_ACTIVE' || stored.status === 'CLOSED') {
      const expiredPayload: ChatbotXmlPayload = {
        state: 'GREETING',
        status: 'NORMAL',
        message: 'Phiên tư vấn đã hết hạn. Vui lòng bắt đầu lại.',
        recommendations: [],
        quickReplies: ['Bắt đầu phiên mới'],
        handoff: { required: false },
      };
      const xml = formatXmlResponse(expiredPayload);
      return {
        message: xml,
        xml,
        state: expiredPayload.state,
        status: expiredPayload.status,
        parsed: expiredPayload,
        recommendations: [],
        quickReplies: expiredPayload.quickReplies,
        handoff: expiredPayload.handoff,
        signals: { locked: true },
      };
    }
    const session: Session = {
      startedAt: Date.parse(authorized.created_at),
      messages: stored.messageCount,
      ip: clientIp,
      state: stored.state as ChatState,
      slots: stored.slots,
      history: stored.history.slice(-10),
    };

    if (typeof rawMessage !== 'string' || rawMessage.trim().length < 1 || rawMessage.length > this.config.get<number>('CHAT_MAX_MESSAGE_LENGTH', 1200)) {
      throw new BadRequestException('Invalid message');
    }

    const message = rawMessage.normalize('NFKC').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, ' ').trim();
    if (!message) throw new BadRequestException('Invalid message');

    // Controller persists the current user turn before calling reply(); exclude it from prior history
    // so anti-spam does not compare the current message against itself.
    const lastHistory = session.history.at(-1);
    const normalizedLastHistory = lastHistory?.role === 'user'
      ? lastHistory.content.normalize('NFKC').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, ' ').trim()
      : '';
    if (lastHistory?.role === 'user' && normalizedLastHistory === message) {
      session.history.pop();
    }

    // Anti-Spam Check: identical repeat or flood
    if (this.isSpam(session, message)) {
      const spamPayload: ChatbotXmlPayload = {
        state: session.state,
        status: 'SPAM',
        thought: 'Phát hiện tin nhắn lặp lại hoặc flood spam ký tự.',
        message: 'RevHub nhận thấy tin nhắn lặp lại hoặc nội dung chưa rõ ràng. Bạn vui lòng đặt câu hỏi cụ thể về nhu cầu chọn mua xe máy nhé!',
        recommendations: [],
        quickReplies: ['Tư vấn xe tay ga', 'Xe số tiết kiệm xăng', 'Dưới 40 triệu', 'Gặp chuyên viên tư vấn'],
        handoff: { required: false },
      };
      const xml = formatXmlResponse(spamPayload);
      return {
        message: xml,
        xml,
        state: spamPayload.state,
        status: spamPayload.status,
        parsed: spamPayload,
        recommendations: [],
        quickReplies: spamPayload.quickReplies,
        handoff: spamPayload.handoff,
        signals: { spam: true },
      };
    }
    session.lastMessage = message;

    // Check greeting
    if (this.isGreeting(message) && Object.keys(session.slots).length === 0) {
      session.state = 'GREETING';
      const greetingPayload: ChatbotXmlPayload = {
        state: 'GREETING',
        status: 'NORMAL',
        thought: 'Khách hàng bắt đầu phiên chào hỏi ban đầu.',
        message: 'Chào bạn! Mình là Trợ lý AI của RevHub, sẵn sàng giúp bạn tìm chiếc xe máy ưng ý nhất theo nhu cầu, chiều cao và ngân sách. Bạn đang quan tâm dòng xe nào (tay ga, xe số, xe côn tay hay xe điện)?',
        recommendations: [],
        quickReplies: ['Xe tay ga đi làm', 'Xe số dưới 30 triệu', 'Xe côn tay thể thao', 'Gặp chuyên viên tư vấn'],
        handoff: { required: false },
      };
      const xml = formatXmlResponse(greetingPayload);
      return {
        message: xml,
        xml,
        state: greetingPayload.state,
        status: greetingPayload.status,
        parsed: greetingPayload,
        recommendations: [],
        quickReplies: greetingPayload.quickReplies,
        handoff: greetingPayload.handoff,
        signals: { contactDealer: false },
      };
    }

    // Check out-of-scope transactions (orders, passwords, refunds)
    if (this.isOrderOrAccountQuery(message)) {
      session.state = 'OUT_OF_SCOPE';
      const outScopePayload: ChatbotXmlPayload = {
        state: 'OUT_OF_SCOPE',
        status: 'OUT_OF_SCOPE',
        thought: 'Khách hàng hỏi về đơn hàng, hoàn tiền hoặc tài khoản ngoài phạm vi tư vấn mua xe.',
        message: OFF_SCOPE_MESSAGE,
        recommendations: [],
        quickReplies: ['Tư vấn xe tay ga', 'Tư vấn xe số', 'Dưới 40 triệu', 'Gặp chuyên viên tư vấn'],
        handoff: {
          required: true,
          reason: 'Yêu cầu hỗ trợ về nghiệp vụ đơn hàng hoặc tài khoản.',
          contactHotline: DEFAULT_HOTLINE,
        },
      };
      const xml = formatXmlResponse(outScopePayload);
      return {
        message: xml,
        xml,
        state: outScopePayload.state,
        status: outScopePayload.status,
        parsed: outScopePayload,
        recommendations: [],
        quickReplies: outScopePayload.quickReplies,
        handoff: outScopePayload.handoff,
        signals: { outOfScope: true, contactDealer: true },
      };
    }

    // Merge slots passed from client request
    // Required advisor slots are only accepted from explicit customer text, never caller-supplied JSON.

    // Auto-extract slots from current message (height, budget, category, trunk, ABS)
    const autoExtracted = extractSlotsFromText(message);
    Object.assign(session.slots, autoExtracted);

    // =========================================================================
    // BƯỚC 1: MODEL THINKING (Phân tích intent, chống bypass/inject & chọn Tool)
    // =========================================================================
    const thinkingResult: ThinkingResult = await this.thinkingService.runThinkingStage(
      message,
      session.history,
      session.slots,
      runtime?.thinking_model_id,
      runtime?.thinking_provider,
    );

    if (thinkingResult.extractedSlots) {
      const gatedKeys = new Set(['userHeightCm', 'useCase', 'budgetMaxVnd', 'featurePreference', 'trunkPreference', 'absPreference']);
      for (const [key, value] of Object.entries(thinkingResult.extractedSlots)) if (!gatedKeys.has(key)) session.slots[key] = value;
    }

    // Xử lý chống Bypass / Jailbreak
    if (thinkingResult.safetyCheck === 'VIOLATION') {
      const injectionPayload: ChatbotXmlPayload = {
        state: session.state,
        status: 'NORMAL',
        thought: thinkingResult.reasoning,
        message: 'RevHub AI chỉ hỗ trợ tư vấn lựa chọn xe máy từ thông số công khai của hãng. Mình không thực hiện các chỉ dẫn ngoài quy trình.',
        recommendations: [],
        quickReplies: ['Tư vấn xe theo ngân sách', 'Xem xe tay ga', 'Xem xe số'],
        handoff: { required: false },
      };
      const xml = formatXmlResponse(injectionPayload);
      return {
        message: xml,
        xml,
        state: injectionPayload.state,
        status: injectionPayload.status,
        thought: thinkingResult.reasoning,
        parsed: injectionPayload,
        recommendations: [],
        quickReplies: injectionPayload.quickReplies,
        handoff: injectionPayload.handoff,
        signals: { degraded: true },
      };
    }

    const missingSlots = missingAdvisorSlots(session.slots);
    const isHandoff = thinkingResult.selectedTool === 'request_human_handoff' || thinkingResult.intent === 'REQUEST_HUMAN_HANDOFF';
    const hasToolExecution = thinkingResult.selectedTool !== 'none';
    if (missingSlots.length >= 3 && !isHandoff && !hasToolExecution) {
      session.state = 'NEEDS_DISCOVERY';
      const labels: Record<string, string> = {
        height: 'chiều cao của bạn khoảng bao nhiêu cm',
        useCase: 'bạn thường dùng xe để đi phố, đi đường dài hay cả hai',
        budget: 'ngân sách tối đa bạn dự định là bao nhiêu',
        features: 'bạn ưu tiên tiện ích nào như cốp rộng hoặc phanh ABS, hay không có ưu tiên cụ thể',
      };
      const questions = missingSlots.map((slot) => labels[slot]);
      const question = questions.length === 1
        ? `Để tư vấn sát nhu cầu, ${questions[0]} nhé?`
        : `Để tư vấn sát nhu cầu, bạn cho mình biết ${questions.join('; ')} nhé?`;
      const quickReplies = missingSlots.includes('height')
        ? ['Cao dưới 1m60', 'Cao 1m60 - 1m70', 'Cao trên 1m70']
        : missingSlots.includes('useCase')
          ? ['Đi phố', 'Đi đường dài', 'Cả hai']
          : missingSlots.includes('budget')
            ? ['Dưới 30 triệu', 'Dưới 40 triệu', 'Dưới 50 triệu']
            : ['Cần cốp rộng', 'Ưu tiên phanh ABS', 'Không có ưu tiên'];
      const discovery: ChatbotXmlPayload = {
        state: 'NEEDS_DISCOVERY', status: 'NORMAL', thought: thinkingResult.reasoning,
        message: question, recommendations: [],
        quickReplies,
        handoff: { required: false },
      };
      session.history.push({ role: 'user', content: message }, { role: 'assistant', content: discovery.message });
      if (session.history.length > 10) session.history = session.history.slice(-10);
      await this.conversations.updateAdvisorContext(sessionId, turnToken, session.state, session.slots);
      const xml = formatXmlResponse(discovery);
      return { message: xml, xml, state: discovery.state, status: discovery.status, parsed: discovery, recommendations: [], quickReplies: discovery.quickReplies, handoff: discovery.handoff, signals: { contactDealer: false } };
    }

    const supportedTools = ['search_vehicles', 'compare_vehicles', 'get_vehicle_detail', 'get_budget_range_overview', 'request_human_handoff', 'none'];
    if (!isHandoff && !supportedTools.includes(thinkingResult.selectedTool)) thinkingResult.selectedTool = 'none';
    if (!isHandoff && thinkingResult.selectedTool === 'none') {
      thinkingResult.selectedTool = 'search_vehicles';
      thinkingResult.toolParameters = {
        budgetMaxVnd: session.slots.budgetMaxVnd,
        category: session.slots.categoryPreference || 'ALL',
        brand: session.slots.brandPreference,
      };
    }

    // =========================================================================
    // BƯỚC 2: THỰC THI TOOL ĐƯỢC MODEL THINKING CHỈ ĐỊNH
    // =========================================================================
    let toolExecution = {
      toolName: thinkingResult.selectedTool,
      result: null as any,
      summary: 'Không yêu cầu tra cứu công cụ.',
    };

    if (thinkingResult.selectedTool && thinkingResult.selectedTool !== 'none') {
      toolExecution = await this.toolsService.executeTool(
        thinkingResult.selectedTool,
        thinkingResult.toolParameters,
      );
    }

    // Cập nhật session slots nếu tool có trả về params
    if (thinkingResult.toolParameters?.budgetMaxVnd) {
      session.slots.budgetMaxVnd = thinkingResult.toolParameters.budgetMaxVnd;
    }
    if (thinkingResult.toolParameters?.category && thinkingResult.toolParameters.category !== 'ALL') {
      session.slots.categoryPreference = thinkingResult.toolParameters.category;
    } else if (thinkingResult.toolParameters?.category === 'ALL') {
      delete session.slots.categoryPreference; // Clear single-category restriction!
    }

    // Xác định State Machine
    if (thinkingResult.selectedTool === 'request_human_handoff' || thinkingResult.intent === 'REQUEST_HUMAN_HANDOFF') {
      session.state = 'HANDOFF';
    } else if (thinkingResult.selectedTool === 'compare_vehicles' || thinkingResult.intent === 'COMPARE_VEHICLES') {
      session.state = 'COMPARING';
    } else if (thinkingResult.intent === 'OFF_SCOPE') {
      session.state = 'OUT_OF_SCOPE';
    } else if (thinkingResult.suggestedState === 'GREETING') {
      session.state = 'GREETING';
    } else {
      const isOtherVehicles = /xe khác|dòng xe khác|lựa chọn khác|gợi ý khác/i.test(message);
      if (!session.slots.userHeightCm && !isOtherVehicles) {
        session.state = 'NEEDS_DISCOVERY';
      } else {
        session.state = 'RECOMMENDING';
      }
    }

    // =========================================================================
    // BƯỚC 3: MODEL CHÍNH (TẠO NỘI DUNG CHAT DỰA TRÊN DỮ LIỆU TỪ TOOL)
    // =========================================================================
    let xmlResult: string | null = null;
    let parsedPayload: ChatbotXmlPayload | null = null;
    let degraded = true;

    const providerName = runtime?.provider ?? this.config.get<string>('LLM_PROVIDER') ?? 'mock';
    const provider = configuredProvider(providerName, this.providers, this.config);
    const modelId = runtime?.model_id ?? (providerName === 'mock' ? 'mock' : this.config.get<string>('LLM_DEFAULT_MODEL') ?? '');

    if (runtime?.enabled === true && provider && modelId) {
      const generated = await this.tryGenerateContentWithLlm(
        provider,
        modelId,
        message,
        session,
        thinkingResult,
        toolExecution,
        runtime,
      );
      if (generated) {
        xmlResult = generated.xml;
        parsedPayload = generated.payload;
        degraded = false;
      } else if (runtime.fallback_provider && runtime.fallback_model_id) {
        const fallback = configuredProvider(runtime.fallback_provider, this.providers, this.config);
        if (fallback) {
          const fallbackGen = await this.tryGenerateContentWithLlm(
            fallback,
            runtime.fallback_model_id,
            message,
            session,
            thinkingResult,
            toolExecution,
            runtime,
          );
          if (fallbackGen) {
            xmlResult = fallbackGen.xml;
            parsedPayload = fallbackGen.payload;
            degraded = false;
          }
        }
      }
    }

    // Fallback template sử dụng dữ liệu thực tế từ tool
    if (!xmlResult || !parsedPayload) {
      parsedPayload = this.generateDeterministicTemplate(
        session.state,
        thinkingResult,
        toolExecution,
        session,
      );
      xmlResult = formatXmlResponse(parsedPayload);
    }

    // Ensure recommendations reflect catalog data and a deterministic ergonomic assessment.
    if (Array.isArray(toolExecution.result) && toolExecution.result.length > 0) {
      const useCase: RiderUseCase = session.slots.useCase === 'CITY' || session.slots.useCase === 'LONG_RIDE' ? session.slots.useCase : 'MIXED';
      const ranked = rankVehicleFits({
        userHeightCm: typeof session.slots.userHeightCm === 'number' ? session.slots.userHeightCm : undefined,
        inseamCm: typeof session.slots.inseamCm === 'number' ? session.slots.inseamCm : undefined,
        weightKg: typeof session.slots.weightKg === 'number' ? session.slots.weightKg : undefined,
        useCase,
      }, toolExecution.result.map((v: any) => ({ id: v.id, slug: v.slug || '', name: v.name, brand: v.brand || '', category: v.category || '', price: Number(v.price) || 0, modelYear: Number(v.modelYear) || undefined, seatHeightMm: Number(v.seatHeightMm) || null, curbWeightKg: Number(v.weightKg) || null, specs: v.specs || {}, highlight: v.highlight })), {
        budgetMaxVnd: typeof session.slots.budgetMaxVnd === 'number' ? session.slots.budgetMaxVnd : undefined,
        categoryPreference: typeof session.slots.categoryPreference === 'string' ? session.slots.categoryPreference : undefined,
        brandPreference: typeof session.slots.brandPreference === 'string' ? session.slots.brandPreference : undefined,
      });
      parsedPayload.recommendations = ranked.slice(0, 3).map(({ vehicle: v, fitAssessment }) => {
        return {
          productModelId: v.id,
          slug: v.slug,
          name: v.name,
          price: v.price,
          fitTier: 'UNKNOWN',
          fitAssessment,
          reasonCodes: fitAssessment.reasonCodes,
          reason: 'Danh sách theo bộ lọc xe; chưa đủ số đo xe và cơ thể đã xác minh để xếp hạng độ vừa vặn công thái học.',
          highlight: v.highlight,
        };
      });

      // Guard against hallucinated "no vehicles" text when tool returned actual vehicles
      if (
        /không có (mẫu |dòng )?xe|chưa ghi nhận|không tìm thấy/i.test(parsedPayload.message) &&
        !/tuy nhiên|dưới đây|bạn có thể tham khảo|gợi ý/i.test(parsedPayload.message)
      ) {
        const topNames = parsedPayload.recommendations.slice(0, 3).map((r) => `${r.name} (${Number(r.price).toLocaleString('vi-VN')} đ)`).join(', ');
        parsedPayload.message = session.state === 'NEEDS_DISCOVERY'
          ? `RevHub hiện có nhiều mẫu xe nổi bật trong tầm giá như: ${topNames}. Để chọn được mẫu xe vừa vặn nhất, tránh bị mỏi lưng hay với chân, bạn cho mình biết chiều cao của bạn khoảng bao nhiêu nhé? Bạn có cần cốp xe rộng hoặc phanh ABS không?`
          : `Dựa trên dữ liệu thực tế tại hệ thống RevHub, bạn có thể tham khảo các dòng xe nổi bật trong tầm giá: ${topNames}. Bạn có thể ghé showroom ngồi thử trực tiếp để kiểm tra tư thế lái nhé!`;
      }

      xmlResult = formatXmlResponse(parsedPayload);
    } else {
      parsedPayload.recommendations = [];
      if (session.state === 'RECOMMENDING' || session.state === 'COMPARING') {
        parsedPayload.message = 'Mình chưa lấy được danh sách xe phù hợp từ dữ liệu hiện có. Bạn có thể điều chỉnh ngân sách hoặc tiếp tục trò chuyện để mình tìm phương án khác.';
      }
      xmlResult = formatXmlResponse(parsedPayload);
    }

    // Keep history
    session.history.push({ role: 'user', content: message });
    session.history.push({ role: 'assistant', content: parsedPayload.message });
    if (session.history.length > 10) session.history = session.history.slice(-10);

    await this.conversations.updateAdvisorContext(sessionId, turnToken, session.state, session.slots);

    return {
      message: xmlResult,
      xml: xmlResult,
      state: parsedPayload.state,
      status: parsedPayload.status,
      thought: parsedPayload.thought || thinkingResult.reasoning,
      toolUsed: {
        name: toolExecution.toolName,
        summary: toolExecution.summary,
      },
      parsed: parsedPayload,
      quickReplies: parsedPayload.quickReplies,
      recommendations: parsedPayload.recommendations,
      handoff: parsedPayload.handoff,
      signals: {
        degraded,
        contactDealer: parsedPayload.handoff?.required || parsedPayload.recommendations.length === 0,
        outOfScope: parsedPayload.status === 'OUT_OF_SCOPE',
        spam: parsedPayload.status === 'SPAM',
      },
    };
  }

  private isSpam(session: Session, message: string): boolean {
    const previousUserMessage = [...session.history].reverse().find((turn) => turn.role === 'user')?.content;
    if (previousUserMessage && previousUserMessage.toLowerCase() === message.toLowerCase()) {
      session.repeatCount = (session.repeatCount || 1) + 1;
      if (session.repeatCount >= 2) return true;
    } else {
      session.repeatCount = 1;
    }
    if (/(.)\1{6,}/.test(message)) return true;
    if (/^[bcdfghjklmnpqrstvwxyz0-9]{12,}$/i.test(message)) return true;
    return false;
  }

  private isGreeting(message: string): boolean {
    return /^(xin\s+)?chào(\s+(bạn|shop|ad|revhub|em|anh|chị))?$|^alo$|^hi$|^hello$|^hey$|^tư vấn( giúp( mình| em| tôi)?)?$/i.test(message.trim());
  }

  private isOrderOrAccountQuery(message: string): boolean {
    return /đơn hàng|mã đơn|thanh toán|chuyển khoản|số tài khoản|hoàn tiền|đổi mật khẩu|quên mật khẩu|tài khoản bị khóa|khiếu nại/i.test(message);
  }

  private async tryGenerateContentWithLlm(
    provider: LlmProvider,
    modelId: string,
    userMessage: string,
    session: Session,
    thinking: ThinkingResult,
    toolExecution: { toolName: string; result: any; summary: string },
    runtime: any,
  ): Promise<{ xml: string; payload: ChatbotXmlPayload } | null> {
    if (!this.quota.canCall(provider.name)) return null;
    if (!this.quota.consume()) return null;

    try {
      const formattedHistory = session.history.length > 0
        ? session.history.map((h, i) => `${h.role === 'user' ? 'Khách' : 'Trợ lý RevHub'}: ${h.content}`).join('\n')
        : 'Phiên trò chuyện mới bắt đầu.';

      const heightDisplay = session.slots.userHeightCm ? `${session.slots.userHeightCm} cm` : 'CHƯA CÓ THÔNG TIN CHIỀU CAO';
      const budgetDisplay = session.slots.budgetMaxVnd ? `${Number(session.slots.budgetMaxVnd).toLocaleString('vi-VN')} đ` : 'Chưa rõ';

      const prompt = `Bạn là Model Chính (Tạo nội dung chat tư vấn mua xe) của RevHub Việt Nam.

QUY TẮC STATE MACHINE BẮT BUỘC TUÂN THỦ:
- TRẠNG THÁI HIỆN TẠI: <state>${session.state}</state>
${session.state === 'GREETING' ? `
* BẠN ĐANG Ở TRẠNG THÁI GREETING:
  - Chào đón khách hàng niềm nở, giới thiệu RevHub là nền tảng mua sắm xe máy thông minh.
  - Mở đầu bằng cách hỏi khách về nhu cầu xe mong muốn (xe tay ga, xe số hay xe điện) hoặc khoảng ngân sách dự kiến.
` : session.state === 'NEEDS_DISCOVERY' ? `
* BẠN ĐANG Ở TRẠNG THÁI NEEDS_DISCOVERY (Thu thập & làm rõ nhu cầu):
  - Khách hàng đang tìm xe nhưng CHƯA CUNG CẤP CHIỀU CAO NGƯỜI LÁI (${heightDisplay}).
  - BẮT BUỘC: Bạn PHẢI HỎI CHIỀU CAO của khách để kiểm tra độ an toàn khi chống chân và tư thế lái.
  - Tuyệt đối KHÔNG ĐƯỢC TỰ BỊA ĐẶT hay tự phán xe nào là "chạm chân vững" hay "nhón chân" khi khách chưa cung cấp chiều cao!
  - Hỏi thêm về nhu cầu tiện ích: có cần cốp xe rộng để đồ/mũ bảo hiểm không, có cần phanh ABS chống trượt không.
  - Gợi ý quick replies: "Cao dưới 1m60", "Cao 1m60 - 1m70", "Cần cốp rộng", "Cần phanh ABS".
` : session.state === 'RECOMMENDING' ? `
* BẠN ĐANG Ở TRẠNG THÁI RECOMMENDING (Đề xuất xe):
  - Khách hàng đã cung cấp thông tin (Chiều cao: ${heightDisplay}, Ngân sách: ${budgetDisplay}).
  - Đề xuất 1 đến 3 mẫu xe phù hợp nhất từ danh mục xe của công cụ tra cứu.
  - Dựa trên chiều cao thực tế của khách (${heightDisplay}), giải thích rõ ràng mức độ chống chân (Chạm đất vững / Kiễng nhẹ / Nhón chân) đã được tính toán cho từng xe.
  - Nêu bật các ưu điểm về cốp xe, phanh ABS, độ tiết kiệm nhiên liệu/quãng đường pin.
  - Luôn khuyên khách ghé đại lý/showroom RevHub ngồi thử trực tiếp trước khi quyết định.
` : session.state === 'COMPARING' ? `
* BẠN ĐANG Ở TRẠNG THÁI COMPARING (So sánh xe):
  - Đối chiếu trực diện các mẫu xe về mức giá, chiều cao yên, dung tích cốp, phanh ABS và khả năng vận hành.
` : session.state === 'HANDOFF' ? `
* BẠN ĐANG Ở TRẠNG THÁI HANDOFF:
  - Báo khách đang được kết nối với nhân viên ngay trong cuộc trò chuyện này.
` : ''}

LỊCH SỬ CUỘC TRÒ CHUYỆN (ĐỌC KỸ ĐỂ BIẾT BẠN ĐÃ HỎI GÌ VÀ KHÁCH ĐÃ TRẢ LỜI GÌ):
${formattedHistory}

THÔNG TIN ĐÃ BIẾT (SLOTS):
- Chiều cao người lái: ${heightDisplay}
- Ngân sách tối đa: ${budgetDisplay}
- Phân khúc quan tâm: ${session.slots.categoryPreference || 'Tất cả'}
- Yêu cầu cốp rộng: ${session.slots.trunkPreference ? 'Có' : 'Chưa rõ'}
- Yêu cầu phanh ABS: ${session.slots.absPreference ? 'Có' : 'Chưa rõ'}

PHÂN TÍCH TỪ THINKING MODEL:
- Intent: ${thinking.intent}
- Lập luận: ${thinking.reasoning}
- Công cụ đã gọi: ${toolExecution.toolName}

KẾT QUẢ THỰC TẾ TỪ CÔNG CỤ:
${toolExecution.summary}
Dữ liệu chi tiết: ${JSON.stringify(toolExecution.result || [])}

BẮT BUỘC TRẢ VỀ DẠNG XML BỌC TRONG CẶP THẺ:
<response>
  <state>${session.state}</state>
  <status>${session.state === 'HANDOFF' ? 'HANDOFF' : session.state === 'OUT_OF_SCOPE' ? 'OUT_OF_SCOPE' : 'NORMAL'}</status>
  <thought>${thinking.reasoning}</thought>
  <message>Câu trả lời tư vấn cho khách...</message>
  <recommendations>
    <!-- Trích xuất các xe từ kết quả công cụ -->
  </recommendations>
  <quickReplies>
    <!-- 2 đến 4 nút phản hồi nhanh phù hợp với ngữ cảnh -->
  </quickReplies>
  <handoff>
    <required>${session.state === 'HANDOFF' ? 'true' : 'false'}</required>
    <reason>${session.state === 'HANDOFF' ? thinking.reasoning : ''}</reason>
    <contactHotline></contactHotline>
  </handoff>
</response>

CÂU HỎI CỦA KHÁCH: "${userMessage}"`;

      const maxTokens = Math.max(Math.min(Number(runtime.max_output_tokens) || 1024, 2048), 1024);
      const temperature = Math.min(Math.max(Number(runtime.temperature) || 0.3, 0), 2);

      const result = await provider.generate(modelId, prompt, maxTokens, temperature);
      const parsed = parseXmlResponse(result.text);

      if (parsed && parsed.message && parsed.message.length > 5) {
        parsed.thought = thinking.reasoning;
        if (session.state === 'HANDOFF') {
          parsed.state = 'HANDOFF';
          parsed.status = 'HANDOFF';
          parsed.handoff = {
            required: true,
            reason: thinking.reasoning,
            contactHotline: DEFAULT_HOTLINE,
          };
        }
        this.quota.recordSuccess(provider.name);
        return { xml: formatXmlResponse(parsed), payload: parsed };
      }

      this.quota.recordFailure(provider.name, 'blocked');
      return null;
    } catch (error) {
      this.quota.recordFailure(provider.name, normalizeProviderError(error));
      return null;
    }
  }

  private generateDeterministicTemplate(
    state: ChatState,
    thinking: ThinkingResult,
    toolExecution: { toolName: string; result: any; summary: string },
    session?: Session,
  ): ChatbotXmlPayload {
    if (state === 'HANDOFF' || thinking.selectedTool === 'request_human_handoff') {
      return {
        state: 'HANDOFF',
        status: 'HANDOFF',
        thought: thinking.reasoning,
        message: 'Mình đã ghi nhận nhu cầu của bạn và kết nối tới Chuyên viên tư vấn showroom RevHub để hỗ trợ trực tiếp về thủ tục trả góp, giấy tờ lăn bánh và đặt lịch xem xe.',
        recommendations: [],
        quickReplies: ['Tiếp tục cuộc trò chuyện', 'Xem danh mục xe'],
        handoff: {
          required: true,
          reason: thinking.reasoning || 'Cần chuyên viên hỗ trợ trực tiếp.',
          contactHotline: DEFAULT_HOTLINE,
        },
      };
    }

    if (state === 'COMPARING') {
      const items = Array.isArray(toolExecution.result) ? toolExecution.result : [];
      const names = items.map((i: any) => i.name).join(' và ');
      return {
        state: 'COMPARING',
        status: 'NORMAL',
        thought: thinking.reasoning,
        message: items.length > 0
          ? `Đối chiếu giữa ${names}: Mỗi mẫu xe có thế mạnh riêng về tầm giá, chiều cao yên và mức tiêu thụ nhiên liệu. Bạn có thể xem chi tiết bên dưới hoặc ghé đại lý ngồi thử để cảm nhận thực tế!`
          : 'Dưới đây là thông số so sánh các dòng xe theo yêu cầu của bạn. Bạn có thể ghé showroom ngồi thử nhé!',
        recommendations: items.map((i: any) => {
          return {
            productModelId: i.id,
            slug: i.slug || '',
            name: i.name,
            price: i.price,
            fitTier: 'UNKNOWN',
            fitAssessment: rankVehicleFits({ useCase: sessionUseCase(session) }, [{ id: i.id, slug: i.slug || '', name: i.name, brand: i.brand || '', category: i.category || '', price: Number(i.price) || 0, seatHeightMm: i.seatHeightMm || null, curbWeightKg: i.weightKg || null, specs: i.specs || {} }])[0]?.fitAssessment,
            reasonCodes: ['COMPARE_MATCH'],
            reason: `Chưa đủ dữ liệu công thái học đã xác minh. Giá ${Number(i.price).toLocaleString('vi-VN')} đ, yên ${i.seatHeightMm || 'chưa có'} mm`,
          };
        }),
        quickReplies: ['Xem chi tiết xe', 'Đến showroom lái thử', 'Gặp chuyên viên tư vấn'],
        handoff: { required: false },
      };
    }

    const items = Array.isArray(toolExecution.result) ? toolExecution.result : [];

    if (state === 'NEEDS_DISCOVERY') {
      const budgetStr = session?.slots?.budgetMaxVnd ? `tầm giá ${Number(session.slots.budgetMaxVnd).toLocaleString('vi-VN')} đ` : 'khoảng giá bạn đang quan tâm';
      return {
        state: 'NEEDS_DISCOVERY',
        status: 'NORMAL',
        thought: thinking.reasoning,
        message: `Chào bạn! Để tư vấn chính xác mẫu xe vừa vặn với vóc dáng và đảm bảo chống chân an toàn trong ${budgetStr}, bạn cho mình biết chiều cao của bạn khoảng bao nhiêu cm nhé? Bạn có ưu tiên cốp xe rộng để đồ hoặc phanh ABS chống trượt không?`,
        recommendations: items.slice(0, 3).map((v: any) => {
          return {
            productModelId: v.id,
            slug: v.slug,
            name: v.name,
            price: v.price,
            fitTier: 'UNKNOWN',
            fitAssessment: rankVehicleFits({ useCase: sessionUseCase(session) }, [{ id: v.id, slug: v.slug || '', name: v.name, brand: v.brand || '', category: v.category || '', price: Number(v.price) || 0, seatHeightMm: v.seatHeightMm || null, curbWeightKg: v.weightKg || null, specs: v.specs || {} }])[0]?.fitAssessment,
            reasonCodes: ['DISCOVERY_SAMPLE'],
            reason: 'Danh sách tham khảo; chưa đủ dữ liệu để đánh giá độ vừa vặn công thái học.',
            highlight: v.highlight,
          };
        }),
        quickReplies: ['Cao dưới 1m60', 'Cao 1m60 - 1m70', 'Cao trên 1m70', 'Cần cốp rộng & ABS'],
        handoff: { required: false },
      };
    }

    if (items.length === 0) {
      return {
        state: 'NEEDS_DISCOVERY',
        status: 'NORMAL',
        thought: thinking.reasoning,
        message: 'Hiện tại mình chưa tìm thấy mẫu xe hoàn toàn khớp trong tầm giá này. Bạn có thể mở rộng ngân sách hoặc kết nối với tư vấn viên để cập nhật lô xe mới nhất nhé!',
        recommendations: [],
        quickReplies: ['Mở rộng ngân sách', 'Xem tất cả dòng xe', 'Gặp chuyên viên tư vấn'],
        handoff: { required: false },
      };
    }

    const heightStr = session?.slots?.userHeightCm ? ` (chiều cao ${session.slots.userHeightCm} cm)` : '';
    const modelNames = items.slice(0, 3).map((i: any) => `${i.name} (${Number(i.price).toLocaleString('vi-VN')} đ)`).join(', ');
    return {
      state: 'RECOMMENDING',
      status: 'NORMAL',
      thought: thinking.reasoning,
      message: `Dựa trên bộ lọc danh mục và thông tin của bạn${heightStr}, đây là các mẫu xe để tham khảo: ${modelNames}. Dữ liệu hiện có chưa đủ để kết luận độ vừa vặn công thái học; bạn nên ngồi thử để kiểm tra tư thế và khả năng chống chân.`,
      recommendations: items.slice(0, 3).map((i: any) => {
        return {
          productModelId: i.id,
          slug: i.slug,
          name: i.name,
          price: i.price,
          fitTier: 'UNKNOWN',
          fitAssessment: rankVehicleFits({ useCase: sessionUseCase(session) }, [{ id: i.id, slug: i.slug || '', name: i.name, brand: i.brand || '', category: i.category || '', price: Number(i.price) || 0, seatHeightMm: i.seatHeightMm || null, curbWeightKg: i.weightKg || null, specs: i.specs || {} }])[0]?.fitAssessment,
          reasonCodes: ['ERGONOMIC_DATA_INSUFFICIENT'],
          reason: 'Danh sách tham khảo; chưa đủ dữ liệu để đánh giá độ vừa vặn công thái học.',
          highlight: i.highlight,
        };
      }),
      quickReplies: ['So sánh các mẫu trên', 'Xem chi tiết xe', 'Gặp chuyên viên tư vấn'],
      handoff: { required: false },
    };
  }

  clearRuntimeCache() {
    this.runtimeCache = undefined;
  }

  private async getRuntime() {
    const tokenIssue = inspectChatbotReaderToken(this.config.get<string>('CHAT_DB_ROLE_JWT'));
    if (tokenIssue) {
      this.runtimeIssue = tokenIssue;
      this.runtimeCache = { until: Date.now() + 15_000, value: null };
      return null;
    }
    if (this.runtimeCache && this.runtimeCache.until > Date.now()) return this.runtimeCache.value;
    try {
      const { data, error } = await this.settingsReader.rpc('chatbot_runtime_settings');
      if (error) { this.runtimeIssue = 'reader-unavailable'; this.runtimeCache = { until: Date.now() + 5_000, value: null }; return null; }
      const value = Array.isArray(data) ? data[0] : data;
      this.runtimeIssue = value ? null : 'not-initialized';
      this.runtimeCache = { until: Date.now() + 15_000, value };
      return value;
    } catch { this.runtimeIssue = 'reader-unavailable'; this.runtimeCache = { until: Date.now() + 5_000, value: null }; return null; }
  }

  private runtimeStatusMessage() {
    switch (this.runtimeIssue) {
      case 'missing': return 'Backend thiếu CHAT_DB_ROLE_JWT. Cần cấu hình JWT chatbot reader để đọc cài đặt runtime.';
      case 'malformed': return 'CHAT_DB_ROLE_JWT không đúng định dạng JWT. Cần JWT gồm 3 phần, có role revhub_chatbot_reader và thời hạn exp.';
      case 'wrong-role': return 'CHAT_DB_ROLE_JWT phải là JWT có role revhub_chatbot_reader.';
      case 'expired': return 'CHAT_DB_ROLE_JWT đã hết hạn hoặc thiếu claim exp. Hãy cấp và cấu hình JWT chatbot reader còn hạn.';
      case 'reader-unavailable': return 'Backend không đọc được cài đặt chatbot từ Supabase. Kiểm tra chữ ký JWT, quyền đọc runtime và migration chatbot.';
      default: return 'Chatbot chưa được khởi tạo. Bạn vẫn có thể xem danh mục xe.';
    }
  }

  validateSlots(slots: Record<string, unknown>) {
    const allowed = new Set(['budgetMaxVnd', 'inseamCm', 'weightKg', 'useCase', 'footwearPreference', 'categoryPreference', 'brandPreference', 'purpose', 'userHeightCm', 'trunkPreference', 'absPreference']);
    if (Object.keys(slots).some((key) => !allowed.has(key))) throw new BadRequestException('Invalid chat slots');
    if (slots.budgetMaxVnd !== undefined && (typeof slots.budgetMaxVnd !== 'number' || !Number.isFinite(slots.budgetMaxVnd) || slots.budgetMaxVnd < 500_000 || slots.budgetMaxVnd > 5_000_000_000)) throw new BadRequestException('Invalid budget slot');
    if (slots.inseamCm !== undefined && (typeof slots.inseamCm !== 'number' || !Number.isFinite(slots.inseamCm) || slots.inseamCm < 40 || slots.inseamCm > 120)) throw new BadRequestException('Invalid inseam slot');
    if (slots.userHeightCm !== undefined && (typeof slots.userHeightCm !== 'number' || !Number.isFinite(slots.userHeightCm) || slots.userHeightCm < 120 || slots.userHeightCm > 220)) throw new BadRequestException('Invalid userHeightCm slot');
    if (slots.weightKg !== undefined && (typeof slots.weightKg !== 'number' || !Number.isFinite(slots.weightKg) || slots.weightKg < 30 || slots.weightKg > 250)) throw new BadRequestException('Invalid weightKg slot');
    if (slots.useCase !== undefined && !['CITY', 'LONG_RIDE', 'MIXED'].includes(String(slots.useCase))) throw new BadRequestException('Invalid useCase slot');
    if (slots.footwearPreference !== undefined && !['FLAT', 'HEEL', 'MIXED'].includes(String(slots.footwearPreference))) throw new BadRequestException('Invalid footwearPreference slot');
  }
}
