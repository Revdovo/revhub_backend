import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CheckoutDto } from '../../src/orders/checkout.dto';

describe('CheckoutDto', () => {
  it('accepts a UUID variantId and rejects unknown caller-set totals', async () => {
    const valid = plainToInstance(CheckoutDto, {
      variantId: '0dc2891c-4503-e42b-d119-663f8136b273',
      fullName: 'Local test customer',
      phone: '0900000000',
      identityNumber: '000000000000',
      province: 'Ho Chi Minh City',
      deliveryMethod: 'STORE',
      paperworkPackage: 'FULL',
    });
    expect(await validate(valid, { whitelist: true, forbidNonWhitelisted: true })).toHaveLength(0);
    const invalid = plainToInstance(CheckoutDto, { variantId: '0dc2891c-4503-e42b-d119-663f8136b273', total_amount: 1 });
    expect((await validate(invalid, { whitelist: true, forbidNonWhitelisted: true })).length).toBeGreaterThan(0);
  });
});
