export type RiderUseCase = 'CITY' | 'LONG_RIDE' | 'MIXED';
export type FitCriterionStatus = 'GOOD_ESTIMATE' | 'POSSIBLE_TRADEOFF' | 'INSUFFICIENT_DATA';
export type FitConfidence = 'HIGH' | 'LOW' | 'NONE';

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
  version: 'rider-fit-v1';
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
  fitTier: 'UNKNOWN';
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
  version: 'rider-fit-v1',
  targets: {
    trunkLeanFromVerticalDeg: { min: 0, max: 25 },
    kneeIncludedAngleDeg: { min: 90, max: 120 },
    elbowIncludedAngleDeg: { min: 120, max: 150 },
  },
};

type ErgonomicSpecs = Record<string, unknown>;

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return value;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function getErgonomicSpecs(specs: Record<string, unknown>): ErgonomicSpecs {
  const value = specs.ergonomics;
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as ErgonomicSpecs
    : {};
}

function getProvenanceIssue(vehicle: FitVehicle, geometry: ErgonomicSpecs): string | undefined {
  const sourceType = asString(geometry.measurementSourceType);
  const sourceUrl = asString(geometry.measurementSourceUrl);
  const sourceName = asString(geometry.measurementSourceName);
  const measurementMethod = asString(geometry.measurementMethod);
  const checkedAt = asString(geometry.measurementCheckedAt);
  const verifiedYear = asFiniteNumber(geometry.modelYearVerified);

  if (!['MANUFACTURER', 'REVHUB_MEASURED'].includes(sourceType || '')) {
    return 'Thiếu loại nguồn của dữ liệu công thái học.';
  }
  let validHttpSource = false;
  try { const parsed = new URL(sourceUrl || ''); validHttpSource = parsed.protocol === 'https:' || parsed.protocol === 'http:'; } catch { validHttpSource = false; }
  if (!validHttpSource || !sourceName || !measurementMethod || !checkedAt || !Number.isFinite(Date.parse(checkedAt))) {
    return 'Thiếu nguồn hoặc ngày kiểm tra dữ liệu công thái học.';
  }
  if (Date.parse(checkedAt) > Date.now()) {
    return 'Ngày kiểm tra dữ liệu công thái học nằm trong tương lai.';
  }
  if (Date.now() - Date.parse(checkedAt) > 2 * 365 * 24 * 60 * 60 * 1000) {
    return 'Dữ liệu công thái học đã quá 2 năm và cần được kiểm tra lại.';
  }
  if (vehicle.modelYear !== undefined && verifiedYear !== vehicle.modelYear) {
    return 'Dữ liệu công thái học chưa được xác nhận cho đúng đời xe.';
  }
  return undefined;
}

function makeUnknownCriterion(explanation: string, values: Record<string, number | string | null>, sources: string[] = []): FitCriterion {
  return { status: 'INSUFFICIENT_DATA', explanation, values, sources, confidence: 'NONE' };
}

export function assessVehicleFit(rider: RiderFitInput, vehicle: FitVehicle): VehicleFitAssessment {
  const geometry = getErgonomicSpecs(vehicle.specs);
  const sourceUrl = asString(geometry.measurementSourceUrl);
  const provenanceIssue = getProvenanceIssue(vehicle, geometry);
  const geometryFields = [
    'seatReferenceHeightMm',
    'frontSeatWidthMm',
    'handlebarOffsetXMm',
    'handlebarOffsetYMm',
    'footrestOffsetXMm',
    'footrestOffsetYMm',
  ] as const;
  const geometryMissing = geometryFields.filter((key) => asFiniteNumber(geometry[key]) === undefined);
  const values: Record<string, number | string | null> = {
    riderHeightCm: rider.userHeightCm ?? null,
    inseamCm: rider.inseamCm ?? null,
    seatHeightMm: vehicle.seatHeightMm,
    seatReferenceHeightMm: asFiniteNumber(geometry.seatReferenceHeightMm) ?? null,
    frontSeatWidthMm: asFiniteNumber(geometry.frontSeatWidthMm) ?? null,
    handlebarOffsetXMm: asFiniteNumber(geometry.handlebarOffsetXMm) ?? null,
    handlebarOffsetYMm: asFiniteNumber(geometry.handlebarOffsetYMm) ?? null,
    footrestOffsetXMm: asFiniteNumber(geometry.footrestOffsetXMm) ?? null,
    footrestOffsetYMm: asFiniteNumber(geometry.footrestOffsetYMm) ?? null,
    measurementSourceName: asString(geometry.measurementSourceName) ?? null,
    measurementCheckedAt: asString(geometry.measurementCheckedAt) ?? null,
  };
  const sources = provenanceIssue ? [] : (sourceUrl ? [sourceUrl] : []);
  const geometryIssue = provenanceIssue || (geometryMissing.length
    ? `Thiếu thông số hình học: ${geometryMissing.join(', ')}.`
    : undefined);

  const stopReach = makeUnknownCriterion(
    geometryIssue || (rider.inseamCm === undefined
      ? 'Cần chiều dài chân trong được đo trực tiếp và kiểm tra thực tế để đánh giá khả năng chống chân.'
      : 'Không thể kết luận khả năng chống chân chỉ từ chiều dài chân trong và chiều cao yên; cần dữ liệu biên dạng yên và kiểm tra ngồi thử.'),
    values,
    sources,
  );

  const seatedPosture = makeUnknownCriterion(
    geometryIssue || 'Chưa có số đo các đoạn cơ thể và phương pháp đã kiểm chứng để tính góc thân, gối và khuỷu tay.',
    values,
    sources,
  );

  const handling = makeUnknownCriterion(
    'Chưa có tải trọng tối đa hoặc dữ liệu hệ thống treo đã xác minh để đánh giá khả năng dắt xe; khối lượng xe chỉ là thông số tham khảo.',
    { ...values, riderWeightKg: rider.weightKg ?? null, curbWeightKg: vehicle.curbWeightKg },
    sources,
  );

  return {
    fitTier: 'UNKNOWN',
    profileVersion: ERGONOMIC_FIT_PROFILE.version,
    useCase: rider.useCase,
    stopReach,
    seatedPosture,
    handling,
    reasonCodes: ['ERGONOMIC_DATA_INSUFFICIENT'],
  };
}

export function rankVehicleFits(
  rider: RiderFitInput,
  vehicles: FitVehicle[],
  filters: CatalogFilters = {},
): RankedVehicleFit[] {
  return vehicles
    .filter((vehicle) => filters.budgetMaxVnd === undefined || vehicle.price <= filters.budgetMaxVnd)
    .filter((vehicle) => !filters.categoryPreference || filters.categoryPreference === 'ALL' || vehicle.category.toUpperCase() === filters.categoryPreference.toUpperCase())
    .filter((vehicle) => !filters.brandPreference || vehicle.brand.toLowerCase() === filters.brandPreference.toLowerCase())
    .map((vehicle) => ({ vehicle, fitAssessment: assessVehicleFit(rider, vehicle) }));
}
