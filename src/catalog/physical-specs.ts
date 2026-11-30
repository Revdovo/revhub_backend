type Specs = Record<string, unknown> | null | undefined;

const hasValue = (value: unknown) =>
  value !== null && value !== undefined && String(value).trim().length > 0;

export function missingPhysicalSpecs(specs: Specs, category: string): string[] {
  const values = specs ?? {};
  const fields: Array<[string, unknown]> = [
    ['curbWeightKg', values.curbWeightKg ?? values.wetWeightKg],
    ['lengthMm', values.lengthMm],
    ['widthMm', values.widthMm],
    ['heightMm', values.heightMm],
    ['wheelbaseMm', values.wheelbaseMm],
    ['seatHeightMm', values.seatHeightMm],
    ['groundClearanceMm', values.groundClearanceMm],
    ...(category === 'ELECTRIC' ? [] : [['fuelTankL', values.fuelTankL] as [string, unknown]]),
    ['frontTire', values.frontTire],
    ['rearTire', values.rearTire],
  ];
  return fields.filter(([, value]) => !hasValue(value)).map(([field]) => field);
}

export function isSellableByPhysicalSpecs(specs: Specs, category: string) {
  return missingPhysicalSpecs(specs, category).length <= 2;
}
