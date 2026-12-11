import { isSellableByPhysicalSpecs, missingPhysicalSpecs } from '../../../src/catalog/physical-specs';

describe('Physical Specs Completeness (missingPhysicalSpecs & isSellableByPhysicalSpecs)', () => {
  const fullSpecs = {
    curbWeightKg: 115,
    lengthMm: 1887,
    widthMm: 687,
    heightMm: 1092,
    wheelbaseMm: 1286,
    seatHeightMm: 775,
    groundClearanceMm: 141,
    fuelTankL: 4.4,
    frontTire: '80/90-14',
    rearTire: '90/90-14',
  };

  it('returns empty missing list for a complete petrol scooter', () => {
    // Arrange & Act
    const missing = missingPhysicalSpecs(fullSpecs, 'SCOOTER');

    // Assert
    expect(missing).toEqual([]);
    expect(isSellableByPhysicalSpecs(fullSpecs, 'SCOOTER')).toBe(true);
  });

  it('exempts fuelTankL for ELECTRIC models and accepts wetWeightKg alias', () => {
    // Arrange
    const electricSpecs = { ...fullSpecs, curbWeightKg: undefined, wetWeightKg: 112, fuelTankL: undefined };

    // Act
    const missing = missingPhysicalSpecs(electricSpecs, 'ELECTRIC');

    // Assert
    expect(missing).toEqual([]);
    expect(isSellableByPhysicalSpecs(electricSpecs, 'ELECTRIC')).toBe(true);
  });

  it('marks model as non-sellable when more than 2 physical specs are missing', () => {
    // Arrange
    const partialSpecs = { seatHeightMm: 780, curbWeightKg: 110 };

    // Act
    const missing = missingPhysicalSpecs(partialSpecs, 'MANUAL');

    // Assert
    expect(missing.length).toBe(8);
    expect(isSellableByPhysicalSpecs(partialSpecs, 'MANUAL')).toBe(false);
    expect(isSellableByPhysicalSpecs(null, 'SCOOTER')).toBe(false);
  });
});
