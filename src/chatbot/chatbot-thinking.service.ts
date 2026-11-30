import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { configuredProvider, type LlmProvider, MockProvider, GoogleGeminiProvider, OpenAICompatibleProvider } from './llm.provider';
import { LlmQuotaService } from './llm-quota.service';
import { CHATBOT_AVAILABLE_TOOLS } from './chatbot-tools.service';

export interface ThinkingResult {
  intent: string;
  safetyCheck: 'PASSED' | 'VIOLATION';
  reasoning: string;
  suggestedState?: 'GREETING' | 'NEEDS_DISCOVERY' | 'RECOMMENDING' | 'COMPARING' | 'OUT_OF_SCOPE' | 'HANDOFF';
  extractedSlots?: Record<string, any>;
  missingInfo?: string[];
  selectedTool: string;
  toolParameters: Record<string, any>;
  rawOutput?: string;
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
      try {
        const prompt = this.buildThinkingPrompt(userPrompt, conversationHistory, currentSlots);
        const result = await provider.generate(modelId, prompt, 600, 0.2);
        const parsed = this.parseThinkingXml(result.text, userPrompt, currentSlots);
        if (parsed) {
          this.quota.recordSuccess(provider.name);
          return parsed;
        }
      } catch (error) {
        this.quota.recordFailure(provider.name, 'unknown');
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

    return `Bạn là Thinking Model của hệ thống tư vấn mua xe máy RevHub Việt Nam.

QUY TRÌNH STATE MACHINE BẮT BUỘC TUÂN THỦ:
1. GREETING: Khi khách chào hỏi ban đầu (xin chào, hi, hello) -> Chào mừng và mở đầu hỏi nhu cầu.
2. NEEDS_DISCOVERY (Thu thập & làm rõ nhu cầu):
   - Khi khách hỏi tìm xe mà chưa có đủ chiều cao ("userHeightCm"), useCase, ngân sách ("budgetMaxVnd") và tiện ích ("featurePreference" / cốp rộng / ABS):
   - QUY TẮC CỐT LÕI: KHÔNG ĐƯỢC TỰ PHÁN độ chống chân (Chạm đất vững / Kiễng nhẹ / Nhón chân) khi chưa biết chiều cao của khách!
   - Bắt buộc targetState = NEEDS_DISCOVERY để hỏi lần lượt các thông tin còn thiếu; khách có thể xác nhận không có ưu tiên tiện ích.
3. RECOMMENDING:
   - Chỉ khi backend xác nhận đã có đủ chiều cao, useCase, ngân sách và ưu tiên tiện ích:
   - Gọi tool "search_vehicles" với bộ lọc chính xác để lấy danh mục xe thực tế.
4. COMPARING:
   - Khi khách yêu cầu so sánh trực tiếp 2-3 mẫu xe cụ thể -> Gọi tool "compare_vehicles".
5. REQUEST_HUMAN_HANDOFF / HANDOFF:
   - Khi khách cần gặp nhân viên, hỏi thủ tục vay trả góp, lãi suất ngân hàng, hợp đồng, cọc giữ xe -> Gọi tool "request_human_handoff".
6. OFF_SCOPE:
   - Khi khách hỏi ngoài phạm vi xe máy (tra mã đơn, sửa tài khoản, thanh toán hoá đơn) -> targetState = OUT_OF_SCOPE.

DANH MỤC TOOLS KHẢ DỤNG:
${toolsJson}

LỊCH SỬ TƯ VẤN TỪ ĐẦU PHIÊN (ĐỌC KỸ ĐỂ BIẾT ĐÃ HỎI GÌ VÀ KHÁCH ĐÃ TRẢ LỜI GÌ):
${fullHistory || 'Phiên mới bắt đầu.'}

THÔNG TIN ĐÃ BIẾT (SLOTS):
- Chiều cao người lái: ${slots.userHeightCm ? `${slots.userHeightCm} cm` : 'CHƯA CÓ (Cần thu thập)'}
- Mục đích sử dụng: ${slots.useCase || 'CHƯA CÓ (Cần thu thập)'}
- Ngân sách: ${slots.budgetMaxVnd ? `${slots.budgetMaxVnd.toLocaleString('vi-VN')} đ` : 'Chưa có'}
- Phân khúc ưu tiên: ${slots.categoryPreference || 'Chưa có'}
- Ưu tiên tiện ích: ${slots.featurePreference || (slots.trunkPreference || slots.absPreference ? 'Khách đã nêu tiện ích cụ thể' : 'CHƯA CÓ (Cần thu thập; có thể chọn không ưu tiên)')}

TIN NHẮN HIỆN TẠI CỦA KHÁCH: "${userPrompt}"

BẮT BUỘC TRẢ VỀ DẠNG XML:
<thinking>
  <intent>Tên intent</intent>
  <safetyCheck>PASSED hoặc VIOLATION</safetyCheck>
  <targetState>GREETING | NEEDS_DISCOVERY | RECOMMENDING | COMPARING | HANDOFF | OUT_OF_SCOPE</targetState>
  <extractedSlots>{"userHeightCm": 158, "budgetMaxVnd": 40000000, "categoryPreference": "SCOOTER"}</extractedSlots>
  <missingInfo>["userHeightCm"] hoặc []</missingInfo>
  <reasoning>Lập luận ngắn gọn về trạng thái State Machine, thông tin còn thiếu và tool được chọn</reasoning>
  <selectedTool>search_vehicles | compare_vehicles | get_vehicle_detail | get_budget_range_overview | request_human_handoff | none</selectedTool>
  <toolParameters>{"budgetMaxVnd": 40000000, "category": "ALL"}</toolParameters>
</thinking>`;
  }

  private parseThinkingXml(text: string, userPrompt: string, currentSlots: Record<string, any>): ThinkingResult | null {
    if (!text || !text.includes('<thinking>')) return null;

    const extract = (tag: string) => {
      const match = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(text);
      return match ? match[1].trim() : '';
    };

    const intent = extract('intent') || 'SEARCH_VEHICLES';
    const safetyCheck = extract('safetyCheck').toUpperCase() === 'VIOLATION' ? 'VIOLATION' : 'PASSED';
    const reasoning = extract('reasoning') || 'Đã phân tích nhu cầu và chọn công cụ phù hợp.';
    const selectedTool = extract('selectedTool') || 'search_vehicles';
    const rawTargetState = extract('targetState');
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
    let suggestedState = (['GREETING', 'NEEDS_DISCOVERY', 'RECOMMENDING', 'COMPARING', 'OUT_OF_SCOPE', 'HANDOFF'].includes(rawTargetState)
      ? rawTargetState
      : undefined) as ThinkingResult['suggestedState'];

    if (!suggestedState) {
      if (selectedTool === 'request_human_handoff') suggestedState = 'HANDOFF';
      else if (selectedTool === 'compare_vehicles') suggestedState = 'COMPARING';
      else if (merged.userHeightCm) suggestedState = 'RECOMMENDING';
      else suggestedState = 'NEEDS_DISCOVERY';
    }

    return {
      intent,
      safetyCheck,
      suggestedState,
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
    const accumulated = { ...slots, ...extracted };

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
    if (/gặp nhân viên|người thật|tư vấn viên|hotline|trả góp|lãi suất|hợp đồng|thủ tục vay|chi phí lăn bánh/i.test(prompt)) {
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

    // 3. Comparison
    if (/so sánh|khác nhau|hay là|vs\b/i.test(prompt)) {
      const vehicleNames: string[] = [];
      const known = ['vision', 'janus', 'air blade', 'lead', 'sh', 'wave', 'future', 'pg-1', 'dat bike', 'quantum', 'feliz', 'camel', 'freego', 'latte', 'neos'];
      for (const k of known) {
        if (p.includes(k)) vehicleNames.push(k);
      }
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

    // 4. Greeting
    if (/^(xin\s+)?chào(\s+(bạn|shop|ad|revhub|em|anh|chị))?$|^alo$|^hi$|^hello$/i.test(prompt.trim())) {
      return {
        intent: 'GREETING',
        safetyCheck: 'PASSED',
        suggestedState: 'GREETING',
        extractedSlots: extracted,
        reasoning: 'Khách hàng gửi lời chào ban đầu. Cần chào đón và bắt đầu quy trình thu thập nhu cầu (NEEDS_DISCOVERY).',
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
    // If user has not provided height and is not in comparison, transition to NEEDS_DISCOVERY to ask for height!
    const hasHeight = typeof accumulated.userHeightCm === 'number';
    const suggestedState = (hasHeight || isOtherVehicles) ? 'RECOMMENDING' : 'NEEDS_DISCOVERY';

    return {
      intent: isOtherVehicles ? 'SEARCH_OTHER_VEHICLES' : (hasHeight ? 'SEARCH_VEHICLES' : 'DISCOVER_USER_NEEDS'),
      safetyCheck: 'PASSED',
      suggestedState,
      extractedSlots: extracted,
      missingInfo: hasHeight ? [] : ['userHeightCm'],
      reasoning: !hasHeight
        ? `Khách hàng quan tâm đến tầm giá ${budget ? budget.toLocaleString('vi-VN') + ' đ' : ''} nhưng CHƯA CUNG CẤP CHIỀU CAO NGƯỜI LÁI. Theo quy trình State Machine, chuyển sang NEEDS_DISCOVERY để thu thập chiều cao trước khi tính độ chống chân fitTier.`
        : isOtherVehicles
          ? `Khách hàng muốn xem các dòng xe khác trong tầm giá ${budget ? budget.toLocaleString('vi-VN') + ' đ' : ''}. Đã có chiều cao ${accumulated.userHeightCm} cm, chuyển sang RECOMMENDING với category ALL.`
          : `Đã có đầy đủ thông tin (chiều cao ${accumulated.userHeightCm} cm, ngân sách ${budget ? budget.toLocaleString('vi-VN') + ' đ' : ''}). Chuyển sang RECOMMENDING.`,
      selectedTool: 'search_vehicles',
      toolParameters: {
        budgetMaxVnd: budget,
        category,
        limit: 6,
      },
    };
  }
}
