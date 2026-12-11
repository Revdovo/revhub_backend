import { assessVehicleFit, rankVehicleFits, type FitVehicle } from '../../../src/chatbot/ergonomic-fit';

describe('Practical Ergonomic Fit Engine (assessVehicleFit & rankVehicleFits)', () => {
  const visionScooter: FitVehicle = {
    id: 'm-vision',
    slug: 'honda-vision',
    name: 'Honda Vision 2025',
    brand: 'Honda',
    category: 'SCOOTER',
    price: 33_000_000,
    seatHeightMm: 761,
    curbWeightKg: 96,
    specs: {
      ridingStyle: 'scooter',
      wheelbaseMm: 1255,
      groundClearanceMm: 120,
      sourceUrl: 'https://www.honda.com.vn/xe-may/san-pham/vision',
      sourceName: 'Honda Việt Nam',
    },
  };

  const tallSportBike: FitVehicle = {
    id: 'm-r15',
    slug: 'yamaha-r15',
    name: 'Yamaha YZF-R15M',
    brand: 'Yamaha',
    category: 'MANUAL',
    price: 86_000_000,
    seatHeightMm: 815,
    curbWeightKg: 141,
    specs: {
      ridingStyle: 'sport',
    },
  };

  const maxiScooter: FitVehicle = {
    id: 'm-pcx',
    slug: 'honda-pcx-160',
    name: 'Honda PCX 160',
    brand: 'Honda',
    category: 'SCOOTER',
    price: 90_000_000,
    seatHeightMm: 764,
    curbWeightKg: 132,
    specs: { ridingStyle: 'maxi-scooter' },
  };

  const bigBike: FitVehicle = {
    id: 'm-cb500',
    slug: 'honda-cb500x',
    name: 'Honda CB500X',
    brand: 'Honda',
    category: 'MANUAL',
    price: 194_000_000,
    seatHeightMm: 830,
    curbWeightKg: 199,
    specs: { ridingStyle: 'adventure' },
  };

  const underbone: FitVehicle = {
    id: 'm-wave',
    slug: 'honda-wave-alpha',
    name: 'Honda Wave Alpha',
    brand: 'Honda',
    category: 'UNDERBONE',
    price: 18_500_000,
    seatHeightMm: 769,
    curbWeightKg: 97,
    specs: { ridingStyle: 'underbone' },
  };

  it('rates a low-seat lightweight scooter as EXCELLENT for a 178cm rider in CITY', () => {
    // Arrange & Act
    const fit = assessVehicleFit({ userHeightCm: 178, useCase: 'CITY' }, visionScooter);

    // Assert
    expect(fit.fitTier).toBe('EXCELLENT');
    expect(fit.stopReach.status).toBe('GOOD_ESTIMATE');
    expect(fit.handling.status).toBe('GOOD_ESTIMATE');
    expect(fit.seatedPosture.status).toBe('GOOD_ESTIMATE');
    expect(fit.reasonCodes).toContain('STOP_REACH_FLAT_FOOT');
    expect(fit.stopReach.sources).toEqual(['https://www.honda.com.vn/xe-may/san-pham/vision']);
  });

  it('rates a moderate seat height as GOOD (balls of feet) using explicit inseamCm with HIGH confidence', () => {
    // Arrange & Act
    const fit = assessVehicleFit({ inseamCm: 77, useCase: 'MIXED' }, maxiScooter);

    // Assert
    expect(fit.fitTier).toBe('GOOD');
    expect(fit.stopReach.confidence).toBe('HIGH');
    expect(fit.reasonCodes).toContain('STOP_REACH_COMFORTABLE');
    expect(fit.reasonCodes).toContain('POSTURE_MAXI_TOURING');
  });

  it('rates a tall heavy bike as CHALLENGING for a 155cm rider', () => {
    // Arrange & Act
    const fit = assessVehicleFit({ userHeightCm: 155, useCase: 'CITY' }, tallSportBike);
    const bigFit = assessVehicleFit({ userHeightCm: 165, useCase: 'LONG_RIDE' }, bigBike);

    // Assert
    expect(fit.fitTier).toBe('CHALLENGING');
    expect(fit.stopReach.status).toBe('POSSIBLE_TRADEOFF');
    expect(fit.handling.status).toBe('POSSIBLE_TRADEOFF');
    expect(fit.seatedPosture.status).toBe('POSSIBLE_TRADEOFF');
    expect(bigFit.reasonCodes).toContain('HANDLING_BIG_BIKE');
  });

  it('rates as MODERATE when rider tiptoes on a lightweight bike and handles underbone/long-ride tradeoffs', () => {
    // Arrange & Act
    const tiptoeFit = assessVehicleFit({ userHeightCm: 162, useCase: 'LONG_RIDE' }, visionScooter);
    const waveFit = assessVehicleFit({ userHeightCm: 168, useCase: 'MIXED' }, underbone);

    // Assert
    expect(tiptoeFit.fitTier).toBe('MODERATE');
    expect(tiptoeFit.seatedPosture.status).toBe('POSSIBLE_TRADEOFF');
    expect(waveFit.reasonCodes).toContain('POSTURE_AGILE_UNDERBONE');
  });

  it('returns UNKNOWN when rider height/inseam or vehicle seatHeightMm is missing', () => {
    // Arrange
    const noSpecsBike: FitVehicle = { ...visionScooter, seatHeightMm: null, curbWeightKg: null, specs: {} };

    // Act
    const noHeight = assessVehicleFit({ useCase: 'CITY' }, visionScooter);
    const noSeat = assessVehicleFit({ userHeightCm: 170, useCase: 'CITY' }, noSpecsBike);

    // Assert
    expect(noHeight.fitTier).toBe('UNKNOWN');
    expect(noHeight.reasonCodes).toContain('RIDER_HEIGHT_NEEDED');
    expect(noSeat.fitTier).toBe('UNKNOWN');
    expect(noSeat.reasonCodes).toContain('SEAT_HEIGHT_MISSING');
    expect(noSeat.handling.status).toBe('INSUFFICIENT_DATA');
  });

  it('ranks vehicles by fit score and filters by budget, category, and brand', () => {
    // Arrange
    const catalog = [tallSportBike, visionScooter, maxiScooter, underbone];

    // Act
    const ranked = rankVehicleFits(
      { userHeightCm: 165, useCase: 'CITY' },
      catalog,
      { budgetMaxVnd: 90_000_000, brandPreference: 'Honda' },
    );

    // Assert
    expect(ranked.map((r) => r.vehicle.brand)).toEqual(['Honda', 'Honda', 'Honda']);
    expect(ranked[0].fitAssessment.score).toBeGreaterThanOrEqual(ranked[1].fitAssessment.score);
  });
});
