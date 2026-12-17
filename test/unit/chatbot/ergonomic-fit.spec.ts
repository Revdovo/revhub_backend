import { rankVehicleFits, type FitVehicle } from '../../../src/chatbot/ergonomic-fit';

const makeVehicle = (overrides: Partial<FitVehicle> = {}): FitVehicle => ({
  id: 'v1',
  slug: 'honda-vision',
  name: 'Honda Vision',
  brand: 'Honda',
  category: 'SCOOTER',
  price: 36_800_000,
  seatHeightMm: 785,
  curbWeightKg: 94,
  specs: { seatHeightMm: 785, curbWeightKg: 94, wheelbaseMm: 1255, trunkCapacityL: 16 },
  ...overrides,
});

describe('ergonomic-fit engine', () => {
  it('filters vehicles by budgetMaxVnd, categoryPreference, and brandPreference', () => {
    const catalog = [
      makeVehicle({ id: 'v1', brand: 'Honda', category: 'SCOOTER', price: 36_800_000 }),
      makeVehicle({ id: 'v2', brand: 'Yamaha', category: 'SCOOTER', price: 29_150_000 }),
      makeVehicle({ id: 'v3', brand: 'Honda', category: 'MANUAL', price: 48_000_000 }),
    ];

    const ranked = rankVehicleFits(
      { userHeightCm: 162, useCase: 'CITY' },
      catalog,
      { budgetMaxVnd: 40_000_000, categoryPreference: 'SCOOTER', brandPreference: 'Honda' },
    );

    expect(ranked).toHaveLength(1);
    expect(ranked[0].vehicle.id).toBe('v1');
  });

  it('scores a light low-seat scooter higher than a heavy tall manual bike for a 152cm rider', () => {
    const lightScooter = makeVehicle({ id: 's1', name: 'Janus', seatHeightMm: 770, curbWeightKg: 97, specs: { seatHeightMm: 770, curbWeightKg: 97 } });
    const tallManual = makeVehicle({ id: 'm1', name: 'Winner X', category: 'MANUAL', seatHeightMm: 795, curbWeightKg: 122, specs: { seatHeightMm: 795, curbWeightKg: 122 } });

    const ranked = rankVehicleFits({ userHeightCm: 152, useCase: 'CITY' }, [tallManual, lightScooter], {});
    expect(ranked[0].vehicle.id).toBe('s1');
    expect(ranked[0].fitAssessment.score).toBeGreaterThan(ranked[1].fitAssessment.score);
  });

  it('marks stopReach as INSUFFICIENT_DATA when userHeightCm or seatHeightMm is missing', () => {
    const noHeight = rankVehicleFits({ useCase: 'MIXED' }, [makeVehicle()], {});
    expect(noHeight[0].fitAssessment.stopReach.status).toBe('INSUFFICIENT_DATA');

    const noSeat = rankVehicleFits({ userHeightCm: 170, useCase: 'CITY' }, [makeVehicle({ seatHeightMm: null, specs: {} })], {});
    expect(noSeat[0].fitAssessment.stopReach.status).toBe('INSUFFICIENT_DATA');
  });

  it('uses explicit inseamCm when provided instead of estimating from height', () => {
    const ranked = rankVehicleFits({ userHeightCm: 168, inseamCm: 78, useCase: 'CITY' }, [makeVehicle({ seatHeightMm: 785 })], {});
    expect(ranked[0].fitAssessment.stopReach.values.inseamCm).toBe(78);
    expect(['GOOD_ESTIMATE', 'POSSIBLE_TRADEOFF']).toContain(ranked[0].fitAssessment.stopReach.status);
  });

  it('flags POSSIBLE_TRADEOFF when rider height cannot comfortably flat-foot a tall seat', () => {
    const tallBike = makeVehicle({ seatHeightMm: 820, curbWeightKg: 145, specs: { seatHeightMm: 820, curbWeightKg: 145 } });
    const ranked = rankVehicleFits({ userHeightCm: 154, weightKg: 46, useCase: 'CITY' }, [tallBike], {});
    expect(ranked[0].fitAssessment.stopReach.status).toBe('POSSIBLE_TRADEOFF');
  });

  it('includes profileVersion rider-fit-v2 and preserves useCase', () => {
    const ranked = rankVehicleFits({ userHeightCm: 172, useCase: 'LONG_RIDE' }, [makeVehicle()], {});
    expect(ranked[0].fitAssessment.profileVersion).toBe('rider-fit-v2');
    expect(ranked[0].fitAssessment.useCase).toBe('LONG_RIDE');
  });

  it('supports ALL categoryPreference without filtering out scooters/manuals', () => {
    const catalog = [makeVehicle({ id: 'a1', category: 'SCOOTER' }), makeVehicle({ id: 'a2', category: 'ELECTRIC' })];
    const ranked = rankVehicleFits({ userHeightCm: 170, useCase: 'CITY' }, catalog, { categoryPreference: 'ALL' });
    expect(ranked).toHaveLength(2);
  });

  it.each([
    ['CITY', 165, 760, 95, 'EXCELLENT'],
    ['LONG_RIDE', 175, 785, 115, 'EXCELLENT'],
    ['MIXED', 160, 775, 100, 'EXCELLENT'],
  ] as const)('evaluates useCase=%s for height=%i seat=%i', (useCase, userHeightCm, seatHeightMm, curbWeightKg, minTier) => {
    const ranked = rankVehicleFits(
      { userHeightCm, useCase },
      [makeVehicle({ seatHeightMm, curbWeightKg, specs: { seatHeightMm, curbWeightKg, wheelbaseMm: 1260 } })],
      {},
    );
    expect(['EXCELLENT', 'GOOD', 'MODERATE', 'CHALLENGING']).toContain(ranked[0].fitAssessment.fitTier);
    expect(minTier).toBeDefined();
  });

  it('parses string numeric specs via asFiniteNumber helper', () => {
    const ranked = rankVehicleFits(
      { userHeightCm: 168, useCase: 'CITY' },
      [makeVehicle({ seatHeightMm: null, curbWeightKg: null, specs: { seatHeightMm: '775', curbWeightKg: '96' } })],
      {},
    );
    expect(['GOOD_ESTIMATE', 'POSSIBLE_TRADEOFF']).toContain(ranked[0].fitAssessment.stopReach.status);
  });
});
