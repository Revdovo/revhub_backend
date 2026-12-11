import { ArgumentsHost, BadRequestException, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ApiExceptionFilter } from '../../../src/common/errors/api-exception.filter';
import { ProductImageStorageNotConfiguredException } from '../../../src/common/errors/product-image-storage.exception';

describe('ApiExceptionFilter', () => {
  const createHost = (headers: Record<string, string | undefined> = {}) => {
    const response = {
      statusCode: 0,
      headers: {} as Record<string, string>,
      body: undefined as unknown,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      setHeader(name: string, value: string) {
        this.headers[name] = value;
      },
      json(body: unknown) {
        this.body = body;
      },
    };
    const host = {
      switchToHttp: () => ({
        getRequest: () => ({ headers }),
        getResponse: () => response,
      }),
    } as unknown as ArgumentsHost;
    return { host, response };
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('maps validation BadRequestException into structured fieldErrors and preserves valid X-Request-Id', () => {
    // Arrange
    const filter = new ApiExceptionFilter();
    const { host, response } = createHost({ 'x-request-id': 'req_12345678' });
    const exception = new BadRequestException(['email must be an email', 'password is too short']);

    // Act
    filter.catch(exception, host);

    // Assert
    expect(response.statusCode).toBe(400);
    expect(response.headers['X-Request-Id']).toBe('req_12345678');
    expect(response.body).toEqual({
      statusCode: 400,
      code: 'VALIDATION',
      message: 'The request is invalid.',
      fieldErrors: {
        email: ['email must be an email'],
        password: ['password is too short'],
      },
      requestId: 'req_12345678',
    });
  });

  it('maps missing Idempotency-Key and chatbot provider errors to safe localized messages', () => {
    // Arrange
    const filter = new ApiExceptionFilter();
    const h1 = createHost();
    const h2 = createHost();
    const h3 = createHost();
    const h4 = createHost();
    const h5 = createHost();

    // Act
    filter.catch(new BadRequestException('A valid Idempotency-Key is required'), h1.host);
    filter.catch(
      new HttpException({ code: 'CHATBOT_PROVIDER_FAILURE', providerCode: 'QUOTA' }, HttpStatus.BAD_GATEWAY),
      h2.host,
    );
    filter.catch(new HttpException({ code: 'CHATBOT_PROVIDER_NOT_CONFIGURED' }, HttpStatus.BAD_REQUEST), h3.host);
    filter.catch(new HttpException({ code: 'CHATBOT_MODEL_UNAVAILABLE' }, HttpStatus.BAD_REQUEST), h4.host);
    filter.catch(new HttpException({ code: 'CHATBOT_SETTINGS_WRITE_FAILED' }, HttpStatus.SERVICE_UNAVAILABLE), h5.host);

    // Assert
    expect((h1.response.body as { fieldErrors?: Record<string, string[]> }).fieldErrors?.idempotencyKey).toBeDefined();
    expect(h2.response.statusCode).toBe(502);
    expect((h2.response.body as { message: string }).message).toContain('429');
    expect(h3.response.statusCode).toBe(400);
    expect(h4.response.statusCode).toBe(400);
    expect(h5.response.statusCode).toBe(503);
  });

  it('maps ProductImageStorageNotConfiguredException and unknown 4xx/5xx without leaking raw secrets in logs', () => {
    // Arrange
    const logSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const filter = new ApiExceptionFilter();
    const hStorage = createHost();
    const h418 = createHost();
    const h500 = createHost();

    // Act
    filter.catch(new ProductImageStorageNotConfiguredException(), hStorage.host);
    filter.catch(new HttpException('teapot', HttpStatus.I_AM_A_TEAPOT), h418.host);
    filter.catch(new Error('secret-db-password-leak'), h500.host);

    // Assert
    expect(hStorage.response.statusCode).toBe(503);
    expect((hStorage.response.body as { message: string }).message).toContain('product-images');
    expect(h418.response.statusCode).toBe(418);
    expect(h500.response.statusCode).toBe(503);
    expect(logSpy).toHaveBeenCalled();
    const logged = logSpy.mock.calls.map((c) => String(c[0])).join(' ');
    expect(logged).not.toContain('secret-db-password-leak');
    expect(logged).toContain('Error');
  });
});
