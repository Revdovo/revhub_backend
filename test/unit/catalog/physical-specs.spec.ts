import { isSellableByPhysicalSpecs, missingPhysicalSpecs } from '../../../src/catalog/physical-specs';

const fullPetrolSpecs = {
  curbWeightKg: 94,
  lengthMm: 1871,
  widthMm: 686,
  heightMm: 1101,
  wheelbaseMm: 1255,
  seatHeightMm: 785,
  groundClearanceMm: 130,
  fuelTankL: 4.9,
  frontTire: '80/90-16',
  rearTire: '90/90-14',
};

describe('physical-specs', () => {
  it('returns empty missing list when all petrol specs are present', () => {
    expect(missingPhysicalSpecs(fullPetrolSpecs, 'SCOOTER')).toEqual([]);
    expect(isSellableByPhysicalSpecs(fullPetrolSpecs, 'SCOOTER')).toBe(true);
  });

  it('accepts wetWeightKg as fallback for curbWeightKg', () => {
    const { curbWeightKg: _, ...rest } = fullPetrolSpecs;
    expect(missingPhysicalSpecs({ ...rest, wetWeightKg: 98 }, 'UNDERBONE')).toEqual([]);
  });

  it('does not require fuelTankL for ELECTRIC category', () => {
    const { fuelTankL: _, ...electricSpecs } = fullPetrolSpecs;
    expect(missingPhysicalSpecs(electricSpecs, 'ELECTRIC')).toEqual([]);
    expect(isSellableByPhysicalSpecs(electricSpecs, 'ELECTRIC')).toBe(true);
  });

  it('requires fuelTankL for petrol categories (SCOOTER, UNDERBONE, MANUAL)', () => {
    const { fuelTankL: _, ...noTank } = fullPetrolSpecs;
    expect(missingPhysicalSpecs(noTank, 'MANUAL')).toContain('fuelTankL');
  });

  it('treats whitespace-only strings and null/undefined as missing', () => {
    expect(missingPhysicalSpecs({ ...fullPetrolSpecs, frontTire: '   ', rearTire: null }, 'SCOOTER')).toEqual([
      'frontTire',
      'rearTire',
    ]);
  });

  it('allows sellable when missing <= 2 specs', () => {
    const { frontTire: _, rearTire: __, ...missingTwo } = fullPetrolSpecs;
    expect(isSellableByPhysicalSpecs(missingTwo, 'SCOOTER')).toBe(true);
  });

  it('marks unsellable when missing > 2 specs or specs is null/undefined', () => {
    const { frontTire: _, rearTire: __, wheelbaseMm: ___, ...missingThree } = fullPetrolSpecs;
    expect(isSellableByPhysicalSpecs(missingThree, 'SCOOTER')).toBe(false);
    expect(isSellableByPhysicalSpecs(null, 'SCOOTER')).toBe(false);
    expect(isSellableByPhysicalSpecs(undefined, 'ELECTRIC')).toBe(false);
  });

  it.each([
    'curbWeightKg',
    'lengthMm',
    'widthMm',
    'heightMm',
    'wheelbaseMm',
    'seatHeightMm',
    'groundClearanceMm',
    'fuelTankL',
    'frontTire',
    'rearTire',
  ])('detects missing field %s on petrol vehicle', (field) => {
    const copy: Record<string, unknown> = { ...fullPetrolSpecs };
    delete copy[field];
    expect(missingPhysicalSpecs(copy, 'SCOOTER')).toEqual([field]);
    expect(isSellableByPhysicalSpecs(copy, 'SCOOTER')).toBe(true);
  });
});
