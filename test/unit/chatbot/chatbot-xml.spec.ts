import {
  compactToolResultForPrompt,
  parseXmlResponse,
  sanitizeCustomerReplyText,
} from '../../../src/chatbot/chatbot.service';

describe('Chatbot XML Parser & Sanitizer', () => {
  it('parses complete <response> XML with recommendations, quickReplies, and handoff', () => {
    const xml = `<response>
      <state>RECOMMENDING</state>
      <status>NORMAL</status>
      <thought>Khách tìm tay ga 40tr</thought>
      <message>Gợi ý Honda Vision phù hợp với bạn.</message>
      <recommendations>
        <item>
          <productModelId>m1</productModelId>
          <slug>honda-vision</slug>
          <name>Honda Vision</name>
          <price>36800000</price>
          <fitTier>EXCELLENT</fitTier>
          <reason>Yên 785mm nhẹ 94kg</reason>
        </item>
      </recommendations>
      <quickReplies>
        <reply>Xem chi tiết Vision</reply>
        <reply>So sánh với Janus</reply>
      </quickReplies>
      <handoff><required>false</required></handoff>
    </response>`;

    const parsed = parseXmlResponse(xml);
    expect(parsed).not.toBeNull();
    expect(parsed!.state).toBe('RECOMMENDING');
    expect(parsed!.message).toBe('Gợi ý Honda Vision phù hợp với bạn.');
    expect(parsed!.recommendations).toHaveLength(1);
    expect(parsed!.quickReplies).toEqual(['Xem chi tiết Vision', 'So sánh với Janus']);
    expect(parsed!.handoff.required).toBe(false);
  });

  it('returns null when <message> tag is missing', () => {
    expect(parseXmlResponse('<response><state>CONSULTING</state></response>')).toBeNull();
    expect(parseXmlResponse('Plain text reply')).toBeNull();
  });

  it('strips stray XML and thinking tags in sanitizeCustomerReplyText', () => {
    const dirty = '<thought>internal</thought><response><message>Chào bạn, xe Vision giá 36.8 triệu.</message></response>';
    const clean = sanitizeCustomerReplyText(dirty);
    expect(clean).not.toContain('<thought>');
    expect(clean).not.toContain('<response>');
    expect(clean).toContain('Chào bạn');
  });

  it('compacts long vehicle tool results to <= 2003 chars for Stage 2 prompt', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      id: `id-${i}`,
      name: `Motorbike ${i}`,
      brand: 'Honda',
      category: 'SCOOTER',
      priceRange: '35-40 triệu',
      seatHeightMm: 785,
      curbWeightKg: 95,
      extraLongField: 'x'.repeat(300),
    }));
    const compacted = compactToolResultForPrompt(many);
    expect(compacted.length).toBeLessThanOrEqual(2003);
    expect(compacted).toContain('Motorbike 0');
    expect(compacted).not.toContain('Motorbike 10');
  });
});
