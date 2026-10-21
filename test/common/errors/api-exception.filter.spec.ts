import { ArgumentsHost, HttpException, Logger } from '@nestjs/common';
import { ApiExceptionFilter } from '../../../src/common/errors/api-exception.filter';

describe('ApiExceptionFilter', () => {
  it('returns only a request ID and safe message and does not log the raw exception', () => {
    let body: unknown;
    let statusCode = 0;
    const headers: Record<string, string> = {};
    const response = {
      status(code: number) { statusCode = code; return this; },
      setHeader(name: string, value: string) { headers[name] = value; },
      json(value: unknown) { body = value; },
    };
    const host = { switchToHttp: () => ({ getRequest: () => ({ headers: { 'x-request-id': 'req-12345678' } }), getResponse: () => response }) } as unknown as ArgumentsHost;
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    new ApiExceptionFilter().catch(new Error('token=secret phone=555-0100 SELECT * FROM private'), host);
    expect(statusCode).toBe(503);
    expect(headers['X-Request-Id']).toBe('req-12345678');
    expect(body).toMatchObject({ code: 'UNAVAILABLE', requestId: 'req-12345678' });
    expect(JSON.stringify(body)).not.toMatch(/secret|555-0100|SELECT/);
    expect(log.mock.calls.flat().join(' ')).not.toMatch(/secret|555-0100|SELECT/);
    log.mockRestore();
  });

  it('does not expose framework validation text', () => {
    let body: unknown;
    const response = { status: () => response, setHeader: () => undefined, json: (value: unknown) => { body = value; } };
    const host = { switchToHttp: () => ({ getRequest: () => ({ headers: {} }), getResponse: () => response }) } as unknown as ArgumentsHost;
    new ApiExceptionFilter().catch(new HttpException({ message: ['private value'], statusCode: 400 }, 400), host);
    expect(body).toMatchObject({ statusCode: 400, code: 'VALIDATION' });
    expect(JSON.stringify(body)).not.toContain('private value');
  });
});
