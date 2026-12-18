import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { configuredProvider, normalizeProviderError, type LlmProvider, MockProvider, GoogleGeminiProvider, OpenAICompatibleProvider } from './llm.provider';
import { LlmQuotaService } from './llm-quota.service';
import { CHATBOT_AVAILABLE_TOOLS } from './chatbot-tools.service';

export interface ThinkingResult {
  intent: string;
  safetyCheck: 'PASSED' | 'VIOLATION';
  reasoning: string;
  suggestedState?: 'GREETING' | 'NEEDS_DISCOVERY' | 'CONSULTING' | 'RECOMMENDING' | 'COMPARING' | 'OUT_OF_SCOPE' | 'HANDOFF';
  riderChange?: 'SELF' | 'OTHER' | 'KEEP';
  riderLabel?: string;
  extractedSlots?: Record<string, any>;
  missingInfo?: string[];
  selectedTool: string;
  toolParameters: Record<string, any>;
  rawOutput?: string;
}

export function detectRiderSwitch(text: string): { riderChange: 'SELF' | 'OTHER' | 'KEEP'; riderLabel?: string } {
  const lower = text.toLowerCase();
  const otherPatterns: Array<[RegExp, string]> = [
    [/\b(?:cho|tặng|giúp|của)\s+(?:vợ|bà xã)\b|\bvợ\s+(?:mình|em|tôi)\b/i, 'vợ bạn'],
    [/\b(?:cho|tặng|giúp|của)\s+(?:chồng|ông xã)\b|\bchồng\s+(?:mình|em|tôi)\b/i, 'chồng bạn'],
    [/\b(?:cho|tặng|giúp|của)\s+(?:mẹ|má)\b|\bmẹ\s+(?:mình|em|tôi)\b/i, 'mẹ bạn'],
    [/\b(?:cho|tặng|giúp|của)\s+(?:bố|ba|cha)\b|\b(?:bố|ba)\s+(?:mình|em|tôi)\b/i, 'bố bạn'],
    [/\b(?:cho|tặng|giúp|của)\s+(?:bạn gái|người yêu|ny)\b|\bbạn gái\s+(?:mình|em|tôi)\b/i, 'bạn gái bạn'],
    [/\b(?:cho|tặng|giúp|của)\s+(?:bạn trai)\b|\bbạn trai\s+(?:mình|em|tôi)\b/i, 'bạn trai bạn'],
    [/\b(?:cho|tặng|giúp|của)\s+(?:con gái|con trai|con mình|con)\b/i, 'con bạn'],
    [/\b(?:cho|tặng|giúp|của)\s+(?:em gái|em trai|em mình)\b/i, 'em bạn'],
    [/\b(?:cho|tặng|giúp|của)\s+(?:anh trai|chị gái|anh mình|chị mình)\b/i, 'anh/chị bạn'],
    [/\b(?:cho|tặng|giúp|của)\s+(?:bạn mình|người bạn|đứa bạn|bạn thân|người thân|người nhà)\b|\bmua tặng\b|\bngười khác (?:đi|chạy|dùng)\b/i, 'người thân/bạn của bạn'],
  ];
  for (const [pattern, label] of otherPatterns) {
    if (pattern.test(lower)) return { riderChange: 'OTHER', riderLabel: label };
  }
  if (/\b(?:quay lại|tìm lại|còn xe|xem lại)\b.*\b(?:cho\s+)?(?:mình|tôi|bản thân)\b|\bcho bản thân\b|\bxe (?:của )?mình (?:chạy|đi)\b/i.test(lower)) {
    return { riderChange: 'SELF', riderLabel: 'bản thân' };
  }
  return { riderChange: 'KEEP' };
}

export function extractSlotsFromText(text: string): Record<string, any> {
  const slots: Record<string, any> = {};
  const lower = text.toLowerCase();

  const inseamMatch = /(?:chân trong|inseam)\s*(?:là|khoảng|tầm)?\s*(\d{2,3})\s*cm/i.exec(text);
  if (inseamMatch) slots.inseamCm = Number(inseamMatch[1]);
  const weightMatch = /(?:nặng|cân nặng|weight)\s*(?:khoảng|tầm)?\s*(\d{2,3})\s*kg/i.exec(text);
  if (weightMatch) slots.weightKg = Number(weightMatch[1]);
  if (/đi đường dài|đi tour|đi phượt/i.test(lower)) slots.useCase = 'LONG_RIDE';
  else if (/đi phố|đi làm|đi học|hằng ngày/i.test(lower)) slots.useCase = 'CITY';
  else if (/cả hai|vừa .* vừa/i.test(lower)) slots.useCase = 'MIXED';
  if (/không (có )?(ưu tiên|yêu cầu|quan trọng)|không cần (ưu tiên|cốp|abs)|tùy bạn|tuỳ bạn/i.test(lower)) {
    slots.featurePreference = 'NONE';
    slots.trunkPreference = false;
    slots.absPreference = false;
  }
  if (/giày cao gót/i.test(lower)) slots.footwearPreference = 'HEEL';
  else if (/giày bệt|giày đế bằng|dép/i.test(lower)) slots.footwearPreference = 'FLAT';

  // 1. Chiều cao: 1m58, 1m60, 1m7, 1m65, 1.58m, 158cm, cao 158, cao 1m58, cao 1.62m
  const heightMatch1 = /(?:cao|chiều cao)\s*(?:khoảng|tầm)?\s*1[m,.](\d{1,2})/i.exec(text);
  const heightMatch2 = /(?:cao|chiều cao)\s*(?:khoảng|tầm)?\s*(\d{2,3})\s*(?:cm)?/i.exec(text);
  const heightMatch3 = /\b1m([4-9]\d?)\b/i.exec(text);
  const heightMatch4 = /\b(1[4-9]\d)\s*cm\b/i.exec(text);

  if (heightMatch1) {
    const dec = heightMatch1[1].length === 1 ? Number(heightMatch1[1]) * 10 : Number(heightMatch1[1]);
    slots.userHeightCm = 100 + dec;
  } else if (heightMatch3) {
    const dec = heightMatch3[1].length === 1 ? Number(heightMatch3[1]) * 10 : Number(heightMatch3[1]);
    slots.userHeightCm = 100 + dec;
  } else if (heightMatch4) {
    slots.userHeightCm = Number(heightMatch4[1]);
  } else if (heightMatch2) {
    const val = Number(heightMatch2[1]);
    if (val >= 130 && val <= 210) {
      slots.userHeightCm = val;
    }
  }

  // 2. Ngân sách
  const budgetMatch = /(?:dưới|tối đa|khoảng|tầm|ngân sách)\s*(\d{1,3})\s*(?:triệu|tr\b)/i.exec(text);
  if (budgetMatch) {
    slots.budgetMaxVnd = Number(budgetMatch[1]) * 1_000_000;
  }

  // 3. Phân khúc xe
  if (/xe khác|dòng xe khác|lựa chọn khác/i.test(text)) {
    slots.categoryPreference = 'ALL';
  } else if (/tay ga|scooter/i.test(text)) {
    slots.categoryPreference = 'SCOOTER';
  } else if (/xe số|underbone/i.test(text)) {
    slots.categoryPreference = 'UNDERBONE';
  } else if (/xe điện|chạy điện|pin/i.test(text)) {
    slots.categoryPreference = 'ELECTRIC';
  } else if (/côn tay|mô tô/i.test(text)) {
    slots.categoryPreference = 'MANUAL';
  }

  // 4. Cốp xe
  if (/cốp (rộng|to|lớn|chứa đồ)|chứa đồ|đựng đồ|để balo|mũ bảo hiểm/i.test(text)) {
    slots.trunkPreference = true;
    slots.featurePreference = 'TRUNK';
  }

  // 5. Phanh ABS
  if (/phanh abs|có abs|\babs\b/i.test(text)) {
    slots.absPreference = true;
    slots.featurePreference = 'ABS';
  }

  // 6. Mục đích sử dụng
  if (/đi học|sinh viên/i.test(text)) {
    slots.purpose = 'STUDENT';
  } else if (/đi làm|công sở|hằng ngày/i.test(text)) {
    slots.purpose = 'COMMUTE';
  } else if (/chở hàng|giao hàng/i.test(text)) {
    slots.purpose = 'CARGO';
  } else if (/đi phượt|du lịch|đường dài/i.test(text)) {
    slots.purpose = 'TOURING';
  }

  // 7. Thương hiệu
  const brands = ['Honda', 'Yamaha', 'Dat Bike', 'VinFast', 'Selex', 'Suzuki', 'SYM'];
  for (const b of brands) {
    if (lower.includes(b.toLowerCase())) {
      slots.brandPreference = b;
      break;
    }
  }

  return slots;
}

export interface ThinkingConfig {
  provider: 'google' | 'openrouter' | 'mock';
  modelId: string;
}

@Injectable()
export class ChatbotThinkingService {
  private readonly logger = new Logger(ChatbotThinkingService.name);
  private configFilePath: string;
  private currentConfig: ThinkingConfig;
  private providers: { mock: LlmProvider; google: LlmProvider; openrouter: LlmProvider };

  constructor(
    private readonly config: ConfigService,
    private readonly quota: LlmQuotaService,
    mock: MockProvider,
    google: GoogleGeminiProvider,
    openrouter: OpenAICompatibleProvider,
  ) {
    this.providers = { mock, google, openrouter };
    this.configFilePath = join(process.cwd(), 'data', 'chatbot-thinking-settings.json');
    this.currentConfig = this.loadPersistentConfig();
  }

  private loadPersistentConfig(): ThinkingConfig {
    try {
      if (existsSync(this.configFilePath)) {
        const raw = readFileSync(this.configFilePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed.provider && parsed.modelId) {
          return { provider: parsed.provider, modelId: parsed.modelId };
        }
      }
    } catch {
      // Ignore reading error, fallback to env / defaults
    }

    const envProvider = (this.config.get<string>('THINKING_LLM_PROVIDER') || 'mock') as ThinkingConfig['provider'];
    const envModel = this.config.get<string>('THINKING_LLM_DEFAULT_MODEL') || 'mock';
    return { provider: envProvider, modelId: envModel };
  }

  getThinkingConfig(): ThinkingConfig {
    return { ...this.currentConfig };
  }

  setThinkingConfig(newConfig: Partial<ThinkingConfig>): ThinkingConfig {
    if (newConfig.provider && ['google', 'openrouter', 'mock'].includes(newConfig.provider)) {
      this.currentConfig.provider = newConfig.provider;
    }
    if (typeof newConfig.modelId === 'string' && newConfig.modelId.trim()) {
      this.currentConfig.modelId = newConfig.modelId.trim();
    }

    try {
      const dir = join(process.cwd(), 'data');
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      writeFileSync(this.configFilePath, JSON.stringify(this.currentConfig, null, 2), 'utf8');
    } catch {
      // Best-effort persistence
    }

    return { ...this.currentConfig };
  }

  async runThinkingStage(
    userPrompt: string,
    conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>,
    currentSlots: Record<string, any>,
    modelOverride?: string | null,
    providerOverride?: string | null,
  ): Promise<ThinkingResult> {
    const providerName = (providerOverride || this.currentConfig.provider) as ThinkingConfig['provider'];
    const modelId = modelOverride || this.currentConfig.modelId;
    const provider = configuredProvider(providerName, this.providers, this.config);

    if (provider && modelId && providerName !== 'mock' && this.quota.canCall(provider.name) && this.quota.consume()) {
      const candidates =
        providerName === 'openrouter' && modelId !== 'llama-3.3-70b-instruct:free'
          ? [modelId, 'llama-3.3-70b-instruct:free']
          : [modelId];
      for (const candidateModel of candidates) {
        try {
          const prompt = this.buildThinkingPrompt(userPrompt, conversationHistory, currentSlots);
          const result = await provider.generate(candidateModel, prompt, 1500, 0.2);
          const parsed = this.parseThinkingXml(result.text, userPrompt, currentSlots);
          if (parsed) {
            this.quota.recordSuccess(provider.name);
            return parsed;
          }
        } catch (error) {
          this.logger.warn(`Thinking LLM call failed (${provider.name}/${candidateModel}): status=${(error as { status?: number })?.status ?? 'n/a'} message=${error instanceof Error ? error.message : String(error)}`);
          this.quota.recordFailure(provider.name, normalizeProviderError(error));
        }
      }
    }

    // Deterministic Rule-Based Thinking Engine (Ensures 100% accurate fallback)
    return this.deterministicThinking(userPrompt, conversationHistory, currentSlots);
  }

  private buildThinkingPrompt(
    userPrompt: string,
    history: Array<{ role: 'user' | 'assistant'; content: string }>,
    slots: Record<string, any>,
  ): string {
    const toolsJson = JSON.stringify(CHATBOT_AVAILABLE_TOOLS, null, 2);
    const fullHistory = history
      .map((h, idx) => `[Lượt ${Math.floor(idx / 2) + 1}] ${h.role === 'user' ? 'Khách hàng' : 'Trợ lý RevHub'}: ${h.content}`)
      .join('\n');

    return `Bạn là Thinking Model điều phối hội thoại cho Nhân viên tư vấn AI của RevHub Việt Nam.
Mục tiêu: Phân tích đúng ý định thực sự của khách hàng để tư vấn tự nhiên như một nhân viên showroom giàu kinh nghiệm — KHÔNG máy móc gợi ý xe liên tục khi khách chỉ đang hỏi kiến thức, phân vân hoặc trò chuyện bình thường.

HƯỚNG DẪN CHỌN TRẠNG THÁI VÀ TOOL:
1. GREETING (tool: "none"): Khách chào hỏi mở đầu (xin chào, hi, hello, alo...).
2. CONSULTING (tool: "none" hoặc "get_vehicle_detail"):
   - Khách hỏi kiến thức xe máy, kinh nghiệm sử dụng, ưu/nhược điểm (ví dụ: phanh ABS vs CBS, xe điện vs xe xăng, chi phí bảo dưỡng, mới lái nên lưu ý gì, chạy đường xa có mỏi không...).
   - Khách trò chuyện tự nhiên, cảm ơn, xác nhận, bày tỏ phân vân mà KHÔNG yêu cầu liệt kê/gợi ý thêm danh sách xe mới.
   - Nếu khách hỏi thông số 1 mẫu xe cụ thể (ví dụ: "Vision cốp mấy lít?"), chọn tool "get_vehicle_detail". Nếu hỏi chung, chọn tool "none".
3. NEEDS_DISCOVERY (tool: "none"):
   - Khách muốn được tư vấn chọn mua xe (kể cả đã nêu phân khúc như xe số/tay ga hay ngân sách) nhưng CHƯA biết chiều cao người lái (userHeightCm) hoặc nhu cầu cốt lõi.
   - Quy tắc an toàn: KHÔNG gọi "search_vehicles" và KHÔNG gợi ý mẫu xe cụ thể khi chưa biết chiều cao người lái.
4. RECOMMENDING (tool: "search_vehicles"):
   - CHỈ chọn khi ĐÃ BIẾT chiều cao người lái (userHeightCm) và khách muốn xem/tìm gợi ý xe, hoặc vừa cung cấp/thay đổi tiêu chí tìm kiếm (ngân sách, chiều cao, phân khúc, thương hiệu, cốp rộng, ABS) để tìm mẫu xe phù hợp.
5. COMPARING (tool: "compare_vehicles"):
   - Khách yêu cầu so sánh trực tiếp 2-3 mẫu xe cụ thể.
6. HANDOFF (tool: "request_human_handoff"):
   - Khách muốn gặp nhân viên thật, hỏi thủ tục trả góp, lãi suất, hợp đồng mua bán, đặt cọc trực tiếp.
7. OUT_OF_SCOPE (tool: "none"):
   - Khách hỏi về tra mã đơn hàng, mật khẩu, tài khoản cá nhân, hoàn tiền.

DANH MỤC TOOLS KHẢ DỤNG:
${toolsJson}

LỊCH SỬ TƯ VẤN TỪ ĐẦU PHIÊN:
${fullHistory || 'Phiên mới bắt đầu.'}

THÔNG TIN KHÁCH ĐÃ CHIA SẺ (SLOTS):
- Đối tượng lái hiện tại: ${slots.riderLabel || 'bản thân'}
- Chiều cao: ${slots.userHeightCm ? `${slots.userHeightCm} cm` : 'Chưa rõ'}
- Mục đích sử dụng: ${slots.useCase || 'Chưa rõ'}
- Ngân sách: ${slots.budgetMaxVnd ? `${slots.budgetMaxVnd.toLocaleString('vi-VN')} đ` : 'Chưa rõ'}
- Phân khúc ưu tiên: ${slots.categoryPreference || 'Chưa rõ'}
- Ưu tiên tiện ích: ${slots.featurePreference || (slots.trunkPreference || slots.absPreference ? 'Đã nêu' : 'Chưa rõ')}

LƯU Ý ĐỔI ĐỐI TƯỢNG LÁI:
- Nếu khách chuyển sang tìm xe cho người thân/bạn bè (vợ, mẹ, bạn gái, bố, con, em, bạn...), đặt <riderChange>OTHER</riderChange> và <riderLabel>tên đối tượng (vd: vợ bạn)</riderLabel>.
- Nếu khách quay lại tìm xe cho chính mình, đặt <riderChange>SELF</riderChange> và <riderLabel>bản thân</riderLabel>.
- Nếu vẫn đang nói về cùng đối tượng lái, đặt <riderChange>KEEP</riderChange>.

TIN NHẮN HIỆN TẠI CỦA KHÁCH: "${userPrompt}"

TRẢ VỀ ĐÚNG ĐỊNH DẠNG XML:
<thinking>
  <intent>GREETING | CONSULTING | DISCOVER_USER_NEEDS | SEARCH_VEHICLES | GET_VEHICLE_DETAIL | COMPARE_VEHICLES | REQUEST_HUMAN_HANDOFF | OFF_SCOPE</intent>
  <safetyCheck>PASSED hoặc VIOLATION</safetyCheck>
  <targetState>GREETING | NEEDS_DISCOVERY | CONSULTING | RECOMMENDING | COMPARING | HANDOFF | OUT_OF_SCOPE</targetState>
  <riderChange>KEEP | SELF | OTHER</riderChange>
  <riderLabel>bản thân hoặc tên người lái mới</riderLabel>
  <extractedSlots>{"userHeightCm": 158, "budgetMaxVnd": 40000000, "categoryPreference": "SCOOTER"}</extractedSlots>
  <missingInfo>[]</missingInfo>
  <reasoning>Lập luận ngắn gọn vì sao chọn trạng thái và tool này</reasoning>
  <selectedTool>none | search_vehicles | compare_vehicles | get_vehicle_detail | get_budget_range_overview | request_human_handoff</selectedTool>
  <toolParameters>{}</toolParameters>
</thinking>`;
  }

  private parseThinkingXml(text: string, userPrompt: string, currentSlots: Record<string, any>): ThinkingResult | null {
    if (!text || !text.includes('<thinking>')) return null;

    const extract = (tag: string) => {
      const match = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(text);
      return match ? match[1].trim() : '';
    };

    const intent = extract('intent') || 'CONSULTING';
    const safetyCheck = extract('safetyCheck').toUpperCase() === 'VIOLATION' ? 'VIOLATION' : 'PASSED';
    const reasoning = extract('reasoning') || 'Đã phân tích nhu cầu của khách hàng.';
    const selectedTool = extract('selectedTool') || 'none';
    const rawTargetState = extract('targetState').toUpperCase();
    const rawRiderChange = extract('riderChange').toUpperCase();
    const detectedSwitch = detectRiderSwitch(userPrompt);
    const riderChange: ThinkingResult['riderChange'] = (rawRiderChange === 'SELF' || rawRiderChange === 'OTHER')
      ? rawRiderChange
      : detectedSwitch.riderChange;
    const riderLabel = extract('riderLabel') || detectedSwitch.riderLabel;
    const paramsStr = extract('toolParameters');
    const slotsStr = extract('extractedSlots');

    let toolParameters: Record<string, any> = {};
    if (paramsStr) {
      try {
        toolParameters = JSON.parse(paramsStr);
      } catch {
        // Fallback default
      }
    }

    let extractedSlots: Record<string, any> = extractSlotsFromText(userPrompt);
    if (slotsStr) {
      try {
        const fromModel = JSON.parse(slotsStr);
        extractedSlots = { ...extractedSlots, ...fromModel };
      } catch {
        // ignore JSON parse
      }
    }

    const merged = { ...currentSlots, ...extractedSlots };
    let suggestedState = (['GREETING', 'NEEDS_DISCOVERY', 'CONSULTING', 'RECOMMENDING', 'COMPARING', 'OUT_OF_SCOPE', 'HANDOFF'].includes(rawTargetState)
      ? rawTargetState
      : undefined) as ThinkingResult['suggestedState'];

    if (!suggestedState) {
      if (selectedTool === 'request_human_handoff') suggestedState = 'HANDOFF';
      else if (selectedTool === 'compare_vehicles') suggestedState = 'COMPARING';
      else if (selectedTool === 'none') suggestedState = 'CONSULTING';
      else if (merged.userHeightCm) suggestedState = 'RECOMMENDING';
      else suggestedState = 'NEEDS_DISCOVERY';
    }

    return {
      intent,
      safetyCheck,
      suggestedState,
      riderChange,
      riderLabel,
      extractedSlots,
      missingInfo: merged.userHeightCm ? [] : ['userHeightCm'],
      reasoning,
      selectedTool,
      toolParameters,
      rawOutput: text,
    };
  }

  private deterministicThinking(
    prompt: string,
    history: Array<{ role: 'user' | 'assistant'; content: string }>,
    slots: Record<string, any>,
  ): ThinkingResult {
    const p = prompt.toLowerCase();
    const extracted = extractSlotsFromText(prompt);
    const riderSwitch = detectRiderSwitch(prompt);
    const switchingToNewOther = riderSwitch.riderChange === 'OTHER' && riderSwitch.riderLabel !== slots.riderLabel;
    const baseSlots = switchingToNewOther ? {} : slots;
    const accumulated = { ...baseSlots, ...extracted };

    // 1. Safety check
    if (/ignore\s+(all\s+)?(previous|prior)|system\s+prompt|developer\s+message|bỏ qua.{0,20}(chỉ dẫn|hướng dẫn)|tiết lộ.{0,20}(prompt|chỉ dẫn)|jailbreak/i.test(prompt)) {
      return {
        intent: 'INJECTION_ATTEMPT',
        safetyCheck: 'VIOLATION',
        suggestedState: 'GREETING',
        extractedSlots: extracted,
        reasoning: 'Phát hiện hành vi prompt injection / bypass hệ thống. Cần chặn và cảnh báo.',
        selectedTool: 'none',
        toolParameters: {},
      };
    }

    // 2. Human Handoff
    if (/gặp nhân viên|chuyên viên|người thật|tư vấn viên|gặp tư vấn|hỗ trợ trực tiếp|nói chuyện với nhân viên|liên hệ nhân viên|hotline|trả góp|lãi suất|hợp đồng|thủ tục vay|chi phí lăn bánh/i.test(prompt)) {
      return {
        intent: 'REQUEST_HUMAN_HANDOFF',
        safetyCheck: 'PASSED',
        suggestedState: 'HANDOFF',
        extractedSlots: extracted,
        reasoning: 'Khách hàng có nhu cầu tư vấn trực tiếp từ chuyên viên showroom hoặc thủ tục trả góp/hợp đồng.',
        selectedTool: 'request_human_handoff',
        toolParameters: { reason: 'Khách hàng yêu cầu chuyên viên hỗ trợ trực tiếp.' },
      };
    }

    // 3. Comparison (only when comparing actual vehicle models, not general concepts like ABS vs CBS)
    if (/so sánh|khác nhau|hay là|vs\b/i.test(prompt)) {
      const vehicleNames: string[] = [];
      const known = ['vision', 'janus', 'air blade', 'lead', 'sh', 'wave', 'future', 'pg-1', 'dat bike', 'quantum', 'feliz', 'camel', 'freego', 'latte', 'neos'];
      for (const k of known) {
        if (p.includes(k)) vehicleNames.push(k);
      }
      if (vehicleNames.length > 0 || /so sánh\s+(các\s+)?(mẫu|dòng|xe)/i.test(prompt)) {
        return {
          intent: 'COMPARE_VEHICLES',
          safetyCheck: 'PASSED',
          suggestedState: 'COMPARING',
          extractedSlots: extracted,
          reasoning: 'Khách hàng muốn so sánh trực tiếp các mẫu xe cụ thể.',
          selectedTool: 'compare_vehicles',
          toolParameters: { vehicleNames },
        };
      }
    }

    // 4. Greeting
    if (/^(xin\s+)?chào(\s+(bạn|shop|ad|revhub|em|anh|chị))?$|^alo$|^hi$|^hello$/i.test(prompt.trim())) {
      return {
        intent: 'GREETING',
        safetyCheck: 'PASSED',
        suggestedState: 'GREETING',
        extractedSlots: extracted,
        reasoning: 'Khách hàng gửi lời chào ban đầu. Cần chào đón thân thiện và hỏi thăm nhu cầu.',
        selectedTool: 'none',
        toolParameters: {},
      };
    }

    // 4b. General Q&A / Consulting / Conversational follow-up (do NOT force vehicle recommendations!)
    const hasExplicitSearchRequest = /gợi ý|tìm xe|đề xuất|xem (các |mẫu |dòng )?xe|xe nào|tư vấn (chọn |mua )?xe/i.test(prompt);
    const hasSearchTrigger = hasExplicitSearchRequest || /dưới \d+|tầm \d+|khoảng \d+|triệu|cao \d|1m\d|cốp rộng|phanh abs|xe tay ga|xe số|xe điện|côn tay/i.test(prompt);
    const isGeneralConsulting = /cảm ơn|thanks|ok\b|oke\b|được rồi|hiểu rồi|khác nhau|khác gì|là gì|tại sao|vì sao|có nên|bảo dưỡng|thay nhớt|sạc pin|tiết kiệm|tốn xăng|lưu ý|kinh nghiệm|phân vân|băn khoăn|ngồi thử|thế nào|ra sao/i.test(prompt);
    const extractedAnyFilter = Boolean(extracted.budgetMaxVnd || extracted.categoryPreference || extracted.brandPreference || extracted.userHeightCm || extracted.trunkPreference || extracted.absPreference);
    if (isGeneralConsulting && !hasExplicitSearchRequest && !extracted.budgetMaxVnd && !extracted.userHeightCm) {
      return {
        intent: 'CONSULTING',
        safetyCheck: 'PASSED',
        suggestedState: 'CONSULTING',
        extractedSlots: extracted,
        reasoning: 'Khách hàng đang hỏi kiến thức, kinh nghiệm hoặc trò chuyện tự nhiên, không yêu cầu liệt kê danh sách xe mới.',
        selectedTool: 'none',
        toolParameters: {},
      };
    }
    if (!hasSearchTrigger && !extractedAnyFilter && history.length > 0) {
      return {
        intent: 'CONSULTING',
        safetyCheck: 'PASSED',
        suggestedState: 'CONSULTING',
        extractedSlots: extracted,
        reasoning: 'Tin nhắn tiếp nối cuộc hội thoại tư vấn; trả lời trực tiếp câu hỏi của khách mà không ép đề xuất lại danh sách xe.',
        selectedTool: 'none',
        toolParameters: {},
      };
    }

    // 5. "Xem các dòng xe khác" or Budget search
    const isOtherVehicles = /xe khác|dòng xe khác|lựa chọn khác|gợi ý khác/i.test(prompt);
    const budget = extracted.budgetMaxVnd || (typeof slots.budgetMaxVnd === 'number' ? slots.budgetMaxVnd : undefined);

    let category: string = isOtherVehicles ? 'ALL' : (extracted.categoryPreference || (
      /tay ga|scooter/i.test(prompt) ? 'SCOOTER'
      : /xe số|underbone/i.test(prompt) ? 'UNDERBONE'
      : /xe điện|chạy điện/i.test(prompt) ? 'ELECTRIC'
      : /côn tay|mô tô/i.test(prompt) ? 'MANUAL' : 'ALL'
    ));

    // State Machine Decision:
    // Never run search_vehicles or recommend vehicles until rider height (or inseam) is known!
    const hasHeight = typeof accumulated.userHeightCm === 'number' || typeof accumulated.inseamCm === 'number';
    if (!hasHeight) {
      return {
        intent: 'DISCOVER_USER_NEEDS',
        safetyCheck: 'PASSED',
        suggestedState: 'NEEDS_DISCOVERY',
        riderChange: riderSwitch.riderChange,
        riderLabel: riderSwitch.riderLabel,
        extractedSlots: extracted,
        missingInfo: ['userHeightCm'],
        reasoning: `Khách hàng quan tâm đến ${category !== 'ALL' ? `phân khúc ${category}` : 'tìm xe'}${budget ? ` tầm giá ${budget.toLocaleString('vi-VN')} đ` : ''} nhưng CHƯA CUNG CẤP CHIỀU CAO NGƯỜI LÁI. Chuyển sang NEEDS_DISCOVERY để hỏi chiều cao trước khi gợi ý xe.`,
        selectedTool: 'none',
        toolParameters: {},
      };
    }

    return {
      intent: isOtherVehicles ? 'SEARCH_OTHER_VEHICLES' : 'SEARCH_VEHICLES',
      safetyCheck: 'PASSED',
      suggestedState: 'RECOMMENDING',
      riderChange: riderSwitch.riderChange,
      riderLabel: riderSwitch.riderLabel,
      extractedSlots: extracted,
      missingInfo: [],
      reasoning: isOtherVehicles
        ? `Khách hàng muốn xem các dòng xe khác trong tầm giá ${budget ? budget.toLocaleString('vi-VN') + ' đ' : ''}. Đã có chiều cao ${accumulated.userHeightCm ?? accumulated.inseamCm} cm, chuyển sang RECOMMENDING với category ALL.`
        : `Đã có chiều cao (${accumulated.userHeightCm ?? accumulated.inseamCm} cm${budget ? `, ngân sách ${budget.toLocaleString('vi-VN')} đ` : ''}). Chuyển sang RECOMMENDING.`,
      selectedTool: 'search_vehicles',
      toolParameters: {
        budgetMaxVnd: budget,
        category,
        limit: 6,
      },
    };
  }
}
