import { ConfigService } from '@nestjs/config';
import {
  ChatbotThinkingService,
  detectRiderSwitch,
  extractSlotsFromText,
} from '../../../src/chatbot/chatbot-thinking.service';
import { LlmQuotaService } from '../../../src/chatbot/llm-quota.service';
import { GoogleGeminiProvider, MockProvider, OpenAICompatibleProvider } from '../../../src/chatbot/llm.provider';

describe('ChatbotThinkingService & Slot Extraction', () => {
  const makeService = () => {
    const config = { get: jest.fn((_k: string, def?: string) => def ?? 'mock') } as unknown as ConfigService;
    const quota = new LlmQuotaService({ get: jest.fn().mockReturnValue(10) } as unknown as ConfigService);
    const mock = new MockProvider();
    const google = { name: 'google', generate: jest.fn() } as unknown as GoogleGeminiProvider;
    const openrouter = { name: 'openrouter', generate: jest.fn() } as unknown as OpenAICompatibleProvider;
    return { svc: new ChatbotThinkingService(config, quota, mock, google, openrouter), openrouter, google, quota };
  };

  it.each([
    ['Tôi cao 1m58 ngân sách 45 triệu', { userHeightCm: 158, budgetMaxVnd: 45_000_000 }],
    ['cao 172 cm tầm 35tr', { userHeightCm: 172, budgetMaxVnd: 35_000_000 }],
    ['chiều cao 1.65m dưới 60 triệu', { userHeightCm: 165, budgetMaxVnd: 60_000_000 }],
    ['chân trong 76cm nặng 62kg đi đường dài', { inseamCm: 76, weightKg: 62, useCase: 'LONG_RIDE' }],
    ['đi làm hằng ngày mang giày bệt', { useCase: 'CITY', footwearPreference: 'FLAT' }],
    ['đi giày cao gót tìm xe điện', { footwearPreference: 'HEEL', categoryPreference: 'ELECTRIC' }],
  ])('extracts slots from "%s"', (text, expected) => {
    expect(extractSlotsFromText(text)).toMatchObject(expected);
  });

  it('extracts category, ABS, and trunk preferences from Vietnamese queries', () => {
    const slots = extractSlotsFromText('Tìm xe tay ga có phanh ABS và cốp rộng');
    expect(slots.categoryPreference).toBe('SCOOTER');
    expect(slots.absPreference).toBe(true);
    expect(slots.trunkPreference).toBe(true);
  });

  it('clears feature preferences when user states no preference', () => {
    const slots = extractSlotsFromText('Tôi không có yêu cầu gì thêm, tùy bạn');
    expect(slots.featurePreference).toBe('NONE');
    expect(slots.absPreference).toBe(false);
    expect(slots.trunkPreference).toBe(false);
  });

  it.each([
    ['Tìm xe cho bạn gái cao 1m52', 'OTHER', 'bạn gái bạn'],
    ['Mua tặng vợ mình đi chợ', 'OTHER', 'vợ bạn'],
    ['Tìm xe cho bố mình', 'OTHER', 'bố bạn'],
    ['Tìm xe cho chính mình đi làm', 'SELF', undefined],
    ['Mình muốn xem thêm mẫu khác', 'KEEP', undefined],
  ])('detectRiderSwitch("%s") -> %s', (text, expectedChange, expectedLabel) => {
    const res = detectRiderSwitch(text);
    if (expectedChange === 'KEEP' || expectedChange === 'SELF') {
      expect(['KEEP', 'SELF']).toContain(res.riderChange);
    } else {
      expect(res.riderChange).toBe(expectedChange);
    }
    if (expectedLabel !== undefined) expect(res.riderLabel).toBe(expectedLabel);
  });

  it('parses valid Stage 1 thinking XML from openrouter provider', async () => {
    const { svc, openrouter } = makeService();
    (openrouter.generate as jest.Mock).mockResolvedValueOnce({
      text: `<thinking>
        <suggestedState>RECOMMENDING</suggestedState>
        <selectedTool>search_vehicles</selectedTool>
        <toolArgs>{"budgetMaxVnd":45000000,"category":"SCOOTER"}</toolArgs>
        <extractedSlots>{"userHeightCm":158,"budgetMaxVnd":45000000}</extractedSlots>
        <reasoning>Khách cao 1m58 tìm tay ga dưới 45tr</reasoning>
      </thinking>`,
    });

    const res = await svc.runThinkingStage('Tôi cao 1m58 tìm tay ga 45tr', [], {}, 'deepseek-v4-flash:free', 'openrouter');
    expect(res.suggestedState).toBe('RECOMMENDING');
    expect(res.selectedTool).toBe('search_vehicles');
    expect(res.extractedSlots).toMatchObject({ userHeightCm: 158, budgetMaxVnd: 45_000_000 });
  });

  it('falls back to llama-3.3-70b-instruct:free when primary openrouter thinking call fails', async () => {
    const { svc, openrouter } = makeService();
    (openrouter.generate as jest.Mock)
      .mockRejectedValueOnce(new Error('Upstream timeout'))
      .mockResolvedValueOnce({
        text: `<thinking><suggestedState>COMPARING</suggestedState><selectedTool>compare_vehicles</selectedTool><toolArgs>{}</toolArgs><extractedSlots>{}</extractedSlots><reasoning>So sánh</reasoning></thinking>`,
      });

    const res = await svc.runThinkingStage('So sánh Vision và Janus', [], {}, 'deepseek-v4-flash:free', 'openrouter');
    expect(openrouter.generate).toHaveBeenCalledTimes(2);
    expect(res.suggestedState).toBe('COMPARING');
    expect(res.selectedTool).toBe('compare_vehicles');
  });

  it('falls back to deterministicThinking when both LLM attempts fail', async () => {
    const { svc, openrouter } = makeService();
    (openrouter.generate as jest.Mock).mockRejectedValue(new Error('Network down'));

    const res = await svc.runThinkingStage('Tôi muốn gặp nhân viên tư vấn', [], {}, 'deepseek-v4-flash:free', 'openrouter');
    expect(res.suggestedState).toBe('HANDOFF');
    expect(res.selectedTool).toBe('request_human_handoff');
  });

  it('routes greeting, needs_discovery, and general consulting deterministically in mock mode', async () => {
    const { svc } = makeService();
    const greet = await svc.runThinkingStage('Xin chào', [], {}, 'mock', 'mock');
    expect(greet.suggestedState).toBe('GREETING');

    const consult = await svc.runThinkingStage('Phanh ABS và CBS khác nhau thế nào?', [], {}, 'mock', 'mock');
    expect(consult.suggestedState).toBe('CONSULTING');

    const recommend = await svc.runThinkingStage('Tôi cao 1m65 tìm xe dưới 40 triệu', [], {}, 'mock', 'mock');
    expect(recommend.selectedTool).toBe('search_vehicles');

    const missingHeight = await svc.runThinkingStage('Mình cần tìm xe số dưới 35 triệu', [], {}, 'mock', 'mock');
    expect(missingHeight.suggestedState).toBe('NEEDS_DISCOVERY');
    expect(missingHeight.selectedTool).toBe('none');
    expect(missingHeight.missingInfo).toEqual(['userHeightCm']);
  });
});
