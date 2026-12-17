import {
  ArgumentsHost,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiExceptionFilter } from '../../../src/common/errors/api-exception.filter';
import { ProductImageStorageNotConfiguredException } from '../../../src/common/errors/product-image-storage.exception';

describe('ApiExceptionFilter', () => {
  const filter = new ApiExceptionFilter();

  const runFilter = (exception: unknown, headers: Record<string, string> = {}) => {
    const status = jest.fn().mockReturnThis();
    const setHeader = jest.fn();
    const json = jest.fn();
    const host = {
      switchToHttp: () => ({
        getRequest: () => ({ headers }),
        getResponse: () => ({ status, setHeader, json }),
      }),
    } as unknown as ArgumentsHost;

    filter.catch(exception, host);
    return { status, setHeader, jsonBody: json.mock.calls[0][0] };
  };

  it('preserves valid x-request-id header and sets response header', () => {
    const { setHeader, jsonBody } = runFilter(new NotFoundException('missing'), { 'x-request-id': 'req-12345678' });
    expect(setHeader).toHaveBeenCalledWith(expect.stringMatching(/^x-request-id$/i), 'req-12345678');
    expect(jsonBody.requestId).toBe('req-12345678');
    expect(jsonBody.code).toBe('NOT_FOUND');
  });

  it('generates UUID requestId when x-request-id is invalid or absent', () => {
    const { jsonBody } = runFilter(new ForbiddenException('denied'), { 'x-request-id': 'bad' });
    expect(jsonBody.requestId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(jsonBody.statusCode).toBe(403);
  });

  it('maps UnauthorizedException to 401 FORBIDDEN code', () => {
    const { jsonBody } = runFilter(new UnauthorizedException());
    expect(jsonBody.statusCode).toBe(401);
    expect(jsonBody.code).toBe('FORBIDDEN');
  });

  it('maps ConflictException to 409 CONFLICT', () => {
    const { jsonBody } = runFilter(new ConflictException());
    expect(jsonBody.statusCode).toBe(409);
    expect(jsonBody.code).toBe('CONFLICT');
  });

  it('extracts fieldErrors for known DTO fields on BadRequestException', () => {
    const { jsonBody } = runFilter(new BadRequestException(['email must be an email', 'password too short']));
    expect(jsonBody.statusCode).toBe(400);
    expect(jsonBody.fieldErrors.email).toEqual(['email must be an email']);
    expect(jsonBody.fieldErrors.password).toEqual(['password too short']);
  });

  it('extracts idempotencyKey error when Idempotency-Key fails', () => {
    const { jsonBody } = runFilter(new BadRequestException('A valid Idempotency-Key is required'));
    expect(jsonBody.fieldErrors.idempotencyKey).toEqual(['A valid Idempotency-Key is required.']);
  });

  it.each([
    ['AUTH', 'API key'],
    ['QUOTA', '429'],
    ['DNS', 'DNS'],
    ['TLS', 'TLS'],
  ])('maps CHATBOT_PROVIDER_FAILURE (%s) to 502 Vietnamese diagnostic message', (providerCode, expectedText) => {
    const ex = new HttpException({ code: 'CHATBOT_PROVIDER_FAILURE', providerCode }, HttpStatus.BAD_GATEWAY);
    const { jsonBody } = runFilter(ex);
    expect(jsonBody.statusCode).toBe(502);
    expect(jsonBody.code).toBe('TEMPORARY');
    expect(jsonBody.message).toContain(expectedText);
  });

  it('maps CHATBOT_PROVIDER_NOT_CONFIGURED and CHATBOT_MODEL_UNAVAILABLE to 400 VALIDATION', () => {
    expect(runFilter(new HttpException({ code: 'CHATBOT_PROVIDER_NOT_CONFIGURED' }, 400)).jsonBody.code).toBe('VALIDATION');
    expect(runFilter(new HttpException({ code: 'CHATBOT_MODEL_UNAVAILABLE' }, 400)).jsonBody.code).toBe('VALIDATION');
  });

  it('maps ProductImageStorageNotConfiguredException to 503 UNAVAILABLE', () => {
    const { jsonBody } = runFilter(new ProductImageStorageNotConfiguredException());
    expect(jsonBody.statusCode).toBe(503);
    expect(jsonBody.message).toContain('product-images');
  });

  it('maps raw Postgres error object using supabase-error.mapper', () => {
    const { jsonBody } = runFilter({ code: '23505', message: 'duplicate key' });
    expect(jsonBody.statusCode).toBe(409);
    expect(jsonBody.code).toBe('CONFLICT');
  });
});
