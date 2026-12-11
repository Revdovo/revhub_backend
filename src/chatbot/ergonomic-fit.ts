export type RiderUseCase = 'CITY' | 'LONG_RIDE' | 'MIXED';
export type FitCriterionStatus = 'GOOD_ESTIMATE' | 'POSSIBLE_TRADEOFF' | 'INSUFFICIENT_DATA';
export type FitConfidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
export type FitTier = 'EXCELLENT' | 'GOOD' | 'MODERATE' | 'CHALLENGING' | 'UNKNOWN';

export interface RiderFitInput {
  userHeightCm?: number;
  inseamCm?: number;
  weightKg?: number;
  useCase: RiderUseCase;
}

export interface FitCriterion {
  status: FitCriterionStatus;
  explanation: string;
  values: Record<string, number | string | null>;
  sources: string[];
  confidence: FitConfidence;
}

export interface ErgonomicFitProfile {
  version: 'rider-fit-v2';
  targets: {
    trunkLeanFromVerticalDeg: { min: number; max: number };
    kneeIncludedAngleDeg: { min: number; max: number };
    elbowIncludedAngleDeg: { min: number; max: number };
  };
}

export interface FitVehicle {
  id: string;
  slug: string;
  name: string;
  brand: string;
  category: string;
  price: number;
  modelYear?: number;
  seatHeightMm: number | null;
  curbWeightKg: number | null;
  specs: Record<string, unknown>;
  highlight?: string;
}

export interface VehicleFitAssessment {
  fitTier: FitTier;
  score: number;
  summary: string;
  profileVersion: ErgonomicFitProfile['version'];
  useCase: RiderUseCase;
  stopReach: FitCriterion;
  seatedPosture: FitCriterion;
  handling: FitCriterion;
  reasonCodes: string[];
}

export interface CatalogFilters {
  budgetMaxVnd?: number;
  categoryPreference?: string;
  brandPreference?: string;
}

export interface RankedVehicleFit {
  vehicle: FitVehicle;
  fitAssessment: VehicleFitAssessment;
}

export const ERGONOMIC_FIT_PROFILE: ErgonomicFitProfile = {
  version: 'rider-fit-v2',
  targets: {
    trunkLeanFromVerticalDeg: { min: 0, max: 25 },
    kneeIncludedAngleDeg: { min: 90, max: 120 },
    elbowIncludedAngleDeg: { min: 120, max: 150 },
  },
};

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function extractSources(specs: Record<string, unknown>): { sources: string[]; sourceName?: string } {
  const ergonomics = specs.ergonomics && typeof specs.ergonomics === 'object' && !Array.isArray(specs.ergonomics)
    ? specs.ergonomics as Record<string, unknown>
    : {};
  const candidates = [
    asString(ergonomics.measurementSourceUrl),
    asString(specs.physicalSpecsSourceUrl),
    asString(specs.sourceUrl),
  ].filter((url): url is string => Boolean(url && /^https?:\/\//i.test(url)));
  const sourceName = asString(ergonomics.measurementSourceName)
    ?? asString(specs.physicalSpecsSourceName)
    ?? asString(specs.sourceName);
  return { sources: [...new Set(candidates)], sourceName };
}

function seatWidthPenaltyMm(ridingStyle: string, category: string): number {
  const style = ridingStyle.toLowerCase();
  const cat = category.toUpperCase();
  if (style.includes('maxi')) return 25;
  if (style.includes('scooter') || cat === 'SCOOTER' || cat === 'ELECTRIC') return 15;
  if (style.includes('underbone') || cat === 'UNDERBONE') return 0;
  return 10; // naked / sport / manual
}

export function assessVehicleFit(rider: RiderFitInput, vehicle: FitVehicle): VehicleFitAssessment {
  const specs = vehicle.specs ?? {};
  const seatHeightMm = vehicle.seatHeightMm ?? asFiniteNumber(specs.seatHeightMm) ?? null;
  const curbWeightKg = vehicle.curbWeightKg ?? asFiniteNumber(specs.curbWeightKg) ?? asFiniteNumber(specs.wetWeightKg) ?? null;
  const ridingStyle = asString(specs.ridingStyle) ?? vehicle.category.toLowerCase();
  const wheelbaseMm = asFiniteNumber(specs.wheelbaseMm) ?? null;
  const groundClearanceMm = asFiniteNumber(specs.groundClearanceMm) ?? null;
  const { sources, sourceName } = extractSources(specs);
  const sourceSuffix = sourceName ? ` (Thông số: ${sourceName})` : '';

  const baseValues: Record<string, number | string | null> = {
    riderHeightCm: rider.userHeightCm ?? null,
    inseamCm: rider.inseamCm ?? null,
    seatHeightMm,
    curbWeightKg,
    ridingStyle,
    wheelbaseMm,
    groundClearanceMm,
  };

  const reasonCodes: string[] = [];
  let score = 50;

  // 1. Stop Reach (Khả năng chống chân)
  let stopReach: FitCriterion;
  let reachTier: 'FLAT_FOOT' | 'BALLS_OF_FEET' | 'TIPTOE' | 'TOO_TALL' | 'UNKNOWN' = 'UNKNOWN';

  if (seatHeightMm !== null && (rider.inseamCm !== undefined || rider.userHeightCm !== undefined)) {
    const estimatedInseamMm = rider.inseamCm !== undefined
      ? rider.inseamCm * 10
      : Math.round((rider.userHeightCm as number) * 4.5);
    const penaltyMm = seatWidthPenaltyMm(ridingStyle, vehicle.category);
    const effectiveSeatMm = seatHeightMm + penaltyMm;
    const deltaMm = estimatedInseamMm - effectiveSeatMm;
    const confidence: FitConfidence = rider.inseamCm !== undefined ? 'HIGH' : 'MEDIUM';
    const heightLabel = rider.inseamCm !== undefined
      ? `chân trong ${rider.inseamCm} cm`
      : `chiều cao ${rider.userHeightCm} cm`;

    if (deltaMm >= 20) {
      reachTier = 'FLAT_FOOT';
      score += 30;
      reasonCodes.push('STOP_REACH_FLAT_FOOT');
      stopReach = {
        status: 'GOOD_ESTIMATE',
        explanation: `Chống chân vững (đặt gần trọn bàn chân): yên ${seatHeightMm} mm rất thoải mái với ${heightLabel}${sourceSuffix}.`,
        values: { ...baseValues, estimatedInseamMm, effectiveSeatMm, deltaMm },
        sources,
        confidence,
      };
    } else if (deltaMm >= -20) {
      reachTier = 'BALLS_OF_FEET';
      score += 20;
      reasonCodes.push('STOP_REACH_COMFORTABLE');
      stopReach = {
        status: 'GOOD_ESTIMATE',
        explanation: `Chống nửa bàn chân thoải mái: yên ${seatHeightMm} mm phù hợp với ${heightLabel} khi đi phố hằng ngày${sourceSuffix}.`,
        values: { ...baseValues, estimatedInseamMm, effectiveSeatMm, deltaMm },
        sources,
        confidence,
      };
    } else if (deltaMm >= -55) {
      reachTier = 'TIPTOE';
      score += 5;
      reasonCodes.push('STOP_REACH_TIPTOE');
      stopReach = {
        status: 'POSSIBLE_TRADEOFF',
        explanation: `Hơi kiễng gót nhẹ: yên ${seatHeightMm} mm hơi cao so với ${heightLabel}, nên ngồi thử thực tế tại showroom để kiểm tra cảm giác dừng đèn đỏ${sourceSuffix}.`,
        values: { ...baseValues, estimatedInseamMm, effectiveSeatMm, deltaMm },
        sources,
        confidence,
      };
    } else {
      reachTier = 'TOO_TALL';
      score -= 20;
      reasonCodes.push('STOP_REACH_TALL');
      stopReach = {
        status: 'POSSIBLE_TRADEOFF',
        explanation: `Yên khá cao (${seatHeightMm} mm) so với ${heightLabel}, có thể phải nhón nhiều khi dừng xe; khuyến nghị ngồi thử trực tiếp trước khi chọn${sourceSuffix}.`,
        values: { ...baseValues, estimatedInseamMm, effectiveSeatMm, deltaMm },
        sources,
        confidence,
      };
    }
  } else if (seatHeightMm !== null) {
    reasonCodes.push('RIDER_HEIGHT_NEEDED');
    stopReach = {
      status: 'INSUFFICIENT_DATA',
      explanation: `Chiều cao yên ${seatHeightMm} mm${sourceSuffix}. Chia sẻ chiều cao người lái để ước tính độ chống chân chính xác hơn.`,
      values: baseValues,
      sources,
      confidence: 'LOW',
    };
  } else {
    reasonCodes.push('SEAT_HEIGHT_MISSING');
    stopReach = {
      status: 'INSUFFICIENT_DATA',
      explanation: 'Mẫu xe chưa có thông số chiều cao yên từ hãng; nên ngồi thử trực tiếp tại showroom.',
      values: baseValues,
      sources,
      confidence: 'NONE',
    };
  }

  // 2. Handling (Độ dễ dắt & kiểm soát trọng lượng)
  let handling: FitCriterion;
  let heavyTradeoff = false;
  if (curbWeightKg !== null) {
    const riderSmall = rider.userHeightCm !== undefined && rider.userHeightCm < 160;
    if (curbWeightKg < 105) {
      score += 15;
      reasonCodes.push('HANDLING_LIGHTWEIGHT');
      handling = {
        status: 'GOOD_ESTIMATE',
        explanation: `Trọng lượng rất nhẹ (${curbWeightKg} kg), dễ dắt, quay đầu gọn trong hẻm và bãi xe đông.`,
        values: { ...baseValues, riderWeightKg: rider.weightKg ?? null },
        sources,
        confidence: 'MEDIUM',
      };
    } else if (curbWeightKg <= 135) {
      score += 10;
      reasonCodes.push('HANDLING_BALANCED');
      handling = {
        status: 'GOOD_ESTIMATE',
        explanation: `Trọng lượng cân bằng (${curbWeightKg} kg), chạy đầm chắc cả trong phố lẫn đường trường.`,
        values: { ...baseValues, riderWeightKg: rider.weightKg ?? null },
        sources,
        confidence: 'MEDIUM',
      };
    } else if (curbWeightKg <= 175) {
      heavyTradeoff = riderSmall;
      score += riderSmall ? -5 : 5;
      reasonCodes.push('HANDLING_HEAVY');
      handling = {
        status: riderSmall ? 'POSSIBLE_TRADEOFF' : 'GOOD_ESTIMATE',
        explanation: riderSmall
          ? `Xe khá đầm (${curbWeightKg} kg), dắt lùi hoặc lên dốc hầm sẽ cần chút lực tay với vóc dáng dưới 1m60.`
          : `Xe đầm chắc (${curbWeightKg} kg), ổn định ở tốc độ cao nhưng nên thử cảm giác dắt xe tại showroom.`,
        values: { ...baseValues, riderWeightKg: rider.weightKg ?? null },
        sources,
        confidence: 'MEDIUM',
      };
    } else {
      heavyTradeoff = true;
      score -= 10;
      reasonCodes.push('HANDLING_BIG_BIKE');
      handling = {
        status: 'POSSIBLE_TRADEOFF',
        explanation: `Xe phân khối lớn trọng lượng ${curbWeightKg} kg, đòi hỏi người lái có kinh nghiệm kiểm soát khi dắt và quay đầu.`,
        values: { ...baseValues, riderWeightKg: rider.weightKg ?? null },
        sources,
        confidence: 'MEDIUM',
      };
    }
  } else {
    handling = {
      status: 'INSUFFICIENT_DATA',
      explanation: 'Chưa có thông số khối lượng bản thân từ hãng; nên thử cảm giác dắt xe trực tiếp.',
      values: { ...baseValues, riderWeightKg: rider.weightKg ?? null },
      sources,
      confidence: 'NONE',
    };
  }

  // 3. Seated Posture & Use-case Fit (Tư thế lái & Mục đích sử dụng)
  const styleLower = ridingStyle.toLowerCase();
  const catUpper = vehicle.category.toUpperCase();
  let seatedPosture: FitCriterion;

  if (styleLower.includes('maxi')) {
    score += rider.useCase === 'LONG_RIDE' || rider.useCase === 'MIXED' ? 15 : 8;
    reasonCodes.push('POSTURE_MAXI_TOURING');
    seatedPosture = {
      status: 'GOOD_ESTIMATE',
      explanation: 'Dáng maxi-scooter yên rộng, tư thế ngả lưng thư thái — rất êm cho cả đi phố lẫn đi đường dài.',
      values: baseValues,
      sources,
      confidence: 'MEDIUM',
    };
  } else if (styleLower.includes('scooter') || catUpper === 'SCOOTER' || catUpper === 'ELECTRIC') {
    const isLongRide = rider.useCase === 'LONG_RIDE';
    score += isLongRide ? 5 : 15;
    reasonCodes.push('POSTURE_UPRIGHT_CITY');
    seatedPosture = {
      status: isLongRide ? 'POSSIBLE_TRADEOFF' : 'GOOD_ESTIMATE',
      explanation: isLongRide
        ? 'Tư thế ngồi thẳng, sàn để chân thoải mái khi đi phố; nếu chạy tour dài thường xuyên nên thử độ êm đệm yên.'
        : 'Tư thế ngồi thẳng tự nhiên, sàn để chân rộng rãi, tối ưu cho nhu cầu đi làm/đi học hằng ngày trong phố.',
      values: baseValues,
      sources,
      confidence: 'MEDIUM',
    };
  } else if (styleLower.includes('underbone') || catUpper === 'UNDERBONE') {
    score += 10;
    reasonCodes.push('POSTURE_AGILE_UNDERBONE');
    seatedPosture = {
      status: 'GOOD_ESTIMATE',
      explanation: 'Dáng xe số gọn gàng, gầm cao linh hoạt, dễ luồn lách và tiết kiệm chi phí vận hành.',
      values: baseValues,
      sources,
      confidence: 'MEDIUM',
    };
  } else {
    const isCity = rider.useCase === 'CITY';
    score += isCity ? 0 : 12;
    reasonCodes.push('POSTURE_SPORT_MANUAL');
    seatedPosture = {
      status: isCity ? 'POSSIBLE_TRADEOFF' : 'GOOD_ESTIMATE',
      explanation: isCity
        ? 'Dáng côn tay/thể thao cho cảm giác lái phấn khích, nhưng cần cân nhắc sự linh hoạt khi kẹt xe hằng ngày.'
        : 'Tư thế lái thể thao chủ động, phù hợp người yêu thích trải nghiệm côn tay và đi đường trường.',
      values: baseValues,
      sources,
      confidence: 'MEDIUM',
    };
  }

  // Final FitTier
  let fitTier: FitTier;
  if (reachTier === 'UNKNOWN') {
    fitTier = 'UNKNOWN';
  } else if (reachTier === 'FLAT_FOOT' && !heavyTradeoff) {
    fitTier = 'EXCELLENT';
  } else if ((reachTier === 'FLAT_FOOT' || reachTier === 'BALLS_OF_FEET') && !heavyTradeoff) {
    fitTier = 'GOOD';
  } else if (reachTier === 'TOO_TALL' || (reachTier === 'TIPTOE' && heavyTradeoff)) {
    fitTier = 'CHALLENGING';
  } else {
    fitTier = 'MODERATE';
  }

  // Concise 1-line summary for card UI
  const specBits: string[] = [];
  if (seatHeightMm !== null) specBits.push(`Yên ${seatHeightMm} mm`);
  if (curbWeightKg !== null) specBits.push(`${curbWeightKg} kg`);
  const specPrefix = specBits.length ? `${specBits.join(' · ')} — ` : '';
  const summary = fitTier === 'EXCELLENT'
    ? `${specPrefix}chống chân vững, dễ làm quen và phù hợp nhu cầu sử dụng.`
    : fitTier === 'GOOD'
      ? `${specPrefix}tư thế thoải mái, cân bằng tốt cho việc đi lại hằng ngày.`
      : fitTier === 'MODERATE'
        ? `${specPrefix}nên ngồi thử trực tiếp tại showroom để kiểm tra cảm giác chống chân.`
        : fitTier === 'CHALLENGING'
          ? `${specPrefix}yên khá cao hoặc trọng lượng lớn so với vóc dáng, nên thử xe kỹ.`
          : `${specPrefix}chia sẻ chiều cao người lái để ước tính độ vừa vặn chi tiết.`;

  return {
    fitTier,
    score,
    summary,
    profileVersion: ERGONOMIC_FIT_PROFILE.version,
    useCase: rider.useCase,
    stopReach,
    seatedPosture,
    handling,
    reasonCodes,
  };
}

export function rankVehicleFits(
  rider: RiderFitInput,
  vehicles: FitVehicle[],
  filters: CatalogFilters = {},
): RankedVehicleFit[] {
  const assessed = vehicles
    .filter((vehicle) => filters.budgetMaxVnd === undefined || vehicle.price <= filters.budgetMaxVnd)
    .filter((vehicle) => !filters.categoryPreference || filters.categoryPreference === 'ALL' || vehicle.category.toUpperCase() === filters.categoryPreference.toUpperCase())
    .filter((vehicle) => !filters.brandPreference || vehicle.brand.toLowerCase() === filters.brandPreference.toLowerCase())
    .map((vehicle) => ({ vehicle, fitAssessment: assessVehicleFit(rider, vehicle) }));

  if (rider.userHeightCm !== undefined || rider.inseamCm !== undefined) {
    assessed.sort((a, b) => b.fitAssessment.score - a.fitAssessment.score || a.vehicle.price - b.vehicle.price);
  }
  return assessed;
}
