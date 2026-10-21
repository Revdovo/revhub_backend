import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { toApiError } from './supabase-error.mapper';
import type { ApiError, ApiErrorCode, SafeError } from './api-error';

interface HttpRequest { headers: Record<string, string | string[] | undefined>; }
interface HttpResponse { status(code: number): HttpResponse; setHeader(name: string, value: string): void; json(body: ApiError): void; }
const safeHttpMappings: Record<number, { code: ApiErrorCode; message: string }> = {
  [HttpStatus.BAD_REQUEST]: { code: 'VALIDATION', message: 'The request is invalid.' },
  [HttpStatus.UNAUTHORIZED]: { code: 'FORBIDDEN', message: 'Authentication is required.' },
  [HttpStatus.FORBIDDEN]: { code: 'FORBIDDEN', message: 'You are not allowed to perform this action.' },
  [HttpStatus.NOT_FOUND]: { code: 'NOT_FOUND', message: 'The requested resource was not found.' },
  [HttpStatus.CONFLICT]: { code: 'CONFLICT', message: 'The request conflicts with the current resource state.' },
  [HttpStatus.PAYLOAD_TOO_LARGE]: { code: 'VALIDATION', message: 'The request body is too large.' },
  [HttpStatus.TOO_MANY_REQUESTS]: { code: 'TEMPORARY', message: 'Please retry the request later.' },
};
const knownFields = ['variantId', 'productModelId', 'rating', 'comment', 'language', 'status', 'reason', 'page', 'pageSize', 'q', 'brand', 'category', 'sort', 'minPrice', 'maxPrice', 'modelId', 'vin', 'color'];

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<HttpRequest>();
    const response = http.getResponse<HttpResponse>();
    const providedId = request.headers['x-request-id'];
    const requestId = typeof providedId === 'string' && /^[A-Za-z0-9._-]{8,128}$/.test(providedId) ? providedId : randomUUID();
    const status = exception instanceof HttpException ? exception.getStatus() : undefined;
    const body = exception instanceof HttpException ? exception.getResponse() : undefined;
    const bodyMessage = typeof body === 'object' && body !== null ? (body as { message?: unknown }).message : undefined;
    const messages = typeof body === 'string' ? [body] : typeof bodyMessage === 'string' ? [bodyMessage] : Array.isArray(bodyMessage) ? bodyMessage.filter((item): item is string => typeof item === 'string') : [];
    let result: Omit<ApiError, 'requestId'>;

    if (status && safeHttpMappings[status]) {
      result = { statusCode: status, ...safeHttpMappings[status] };
      if (status === HttpStatus.BAD_REQUEST && exception instanceof HttpException) {
        const fieldErrors: Record<string, string[]> = {};
        const keyFailure = messages.some((message) => message === 'A valid Idempotency-Key is required');
        if (keyFailure) fieldErrors.idempotencyKey = ['A valid Idempotency-Key is required.'];
        else {
          for (const field of knownFields) {
            if (messages.some((message) => message.includes(field))) fieldErrors[field] = ['Invalid value.'];
          }
          if (!Object.keys(fieldErrors).length) fieldErrors.request = ['One or more request fields are invalid.'];
        }
        result.fieldErrors = fieldErrors;
      }
    } else if (exception instanceof HttpException && status && status < 500) {
      result = { statusCode: status, code: 'VALIDATION', message: 'The request could not be processed.' };
    } else {
      result = toApiError(exception as SafeError);
    }

    response.setHeader('X-Request-Id', requestId);
    if (result.statusCode >= 500) this.logger.error(JSON.stringify({ requestId, statusCode: result.statusCode, code: result.code }));
    response.status(result.statusCode).json({ ...result, requestId });
  }
}

