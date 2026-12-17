import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { toApiError } from './supabase-error.mapper';
import { ProductImageStorageNotConfiguredException } from './product-image-storage.exception';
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
const chatbotProviderMessages: Record<string, string> = {
  AUTH: 'Provider từ chối API key hoặc quyền liệt kê model. Kiểm tra key và quyền của key.',
  ENDPOINT: 'Provider trả 404. Dùng base URL dạng https://host/v1; backend tự thêm /models và /chat/completions.',
  QUOTA: 'Provider đã giới hạn yêu cầu (429). Kiểm tra quota hoặc đợi rồi thử lại.',
  UPSTREAM: 'Proxy/provider đang lỗi hoặc timeout. Kiểm tra dịch vụ proxy và thử lại.',
  DNS: 'Không phân giải được hostname proxy (DNS). Kiểm tra hostname trong URL và DNS trên máy/container chạy backend.',
  TLS: 'Kết nối TLS tới proxy thất bại. Kiểm tra chứng chỉ, hostname trên chứng chỉ, thời gian hệ thống và CA trên máy chạy backend.',
  CONNECTION: 'Không mở được kết nối TCP tới proxy. Kiểm tra firewall, proxy mạng và cổng HTTPS 443 từ máy chạy backend.',
  NETWORK: 'Backend không kết nối được proxy. Kiểm tra DNS, TLS và kết nối mạng từ máy chạy backend.',
  RESPONSE: 'Proxy trả phản hồi không đúng định dạng OpenAI-compatible. Kiểm tra endpoint /models và JSON { data: [...] }.',
};
const knownFields = [
  'fullName', 'phone', 'email', 'password', 'customerName', 'customerPhone', 'durationHours', 'additionalHours',
  'variantId', 'productModelId', 'rating', 'comment', 'language', 'status', 'reason', 'page', 'pageSize', 'q',
  'brand', 'category', 'sort', 'minPrice', 'maxPrice', 'modelId', 'vin', 'color', 'files',
  'identityNumber', 'province', 'orderId', 'decision', 'requestedValue', 'leadId', 'vehicleId',
  'replacementSellerId', 'checkoutHoldMinutes', 'reservationHoldHours', 'minDepositAmount', 'avgGasPricePerLiter',
  'temperature', 'maxOutputTokens',
];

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
    const bodyCode = typeof body === 'object' && body !== null ? (body as { code?: unknown }).code : undefined;
    const providerCode = typeof body === 'object' && body !== null ? (body as { providerCode?: unknown }).providerCode : undefined;
    const messages = typeof body === 'string' ? [body] : typeof bodyMessage === 'string' ? [bodyMessage] : Array.isArray(bodyMessage) ? bodyMessage.filter((item): item is string => typeof item === 'string') : [];
    let result: Omit<ApiError, 'requestId'>;

    if (bodyCode === 'CHATBOT_PROVIDER_FAILURE' && typeof providerCode === 'string' && chatbotProviderMessages[providerCode]) {
      result = { statusCode: HttpStatus.BAD_GATEWAY, code: 'TEMPORARY', message: chatbotProviderMessages[providerCode] };
    } else if (bodyCode === 'CHATBOT_PROVIDER_NOT_CONFIGURED') {
      result = { statusCode: HttpStatus.BAD_REQUEST, code: 'VALIDATION', message: 'Provider chưa được cấu hình trên backend. Kiểm tra base URL và API key trong env rồi khởi động lại backend.' };
    } else if (bodyCode === 'CHATBOT_MODEL_UNAVAILABLE') {
      result = { statusCode: HttpStatus.BAD_REQUEST, code: 'VALIDATION', message: 'Model ID đã chọn không có trong danh sách model provider hiện tại. Tải lại danh sách model rồi chọn lại.' };
    } else if (bodyCode === 'CHATBOT_SETTINGS_WRITE_FAILED') {
      result = { statusCode: HttpStatus.SERVICE_UNAVAILABLE, code: 'UNAVAILABLE', message: 'Không lưu được cài đặt chatbot. Kiểm tra migration, quyền service role và hồ sơ ADMIN.' };
    } else if (exception instanceof ProductImageStorageNotConfiguredException) {
      result = {
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        code: 'UNAVAILABLE',
        message: 'Supabase Storage bucket "product-images" was not found. The public.product_images table stores metadata only; create the bucket in the same Supabase project used by the backend, then retry.',
      };
    } else if (status && safeHttpMappings[status]) {
      result = { statusCode: status, ...safeHttpMappings[status] };
      if (status === HttpStatus.BAD_REQUEST && exception instanceof HttpException) {
        const fieldErrors: Record<string, string[]> = {};
        const keyFailure = messages.some((message) => message === 'A valid Idempotency-Key is required');
        if (keyFailure) fieldErrors.idempotencyKey = ['A valid Idempotency-Key is required.'];
        else {
          for (const field of knownFields) {
            const fieldMessages = messages.filter((message) => message.toLowerCase().includes(field.toLowerCase()));
            if (fieldMessages.length) fieldErrors[field] = fieldMessages;
          }
          if (!Object.keys(fieldErrors).length) fieldErrors.request = ['One or more request fields are invalid.'];
          if (typeof bodyMessage === 'string' && bodyMessage.trim().length > 0 && bodyMessage.trim().length <= 200) {
            result.message = bodyMessage.trim();
          }
        }
        result.fieldErrors = fieldErrors;
      }
    } else if (exception instanceof HttpException && status && status < 500) {
      result = { statusCode: status, code: 'VALIDATION', message: 'The request could not be processed.' };
    } else {
      result = toApiError(exception as SafeError);
    }

    response.setHeader('X-Request-Id', requestId);
    if (result.statusCode >= 500) {
      const errorType = exception instanceof Error ? exception.name : 'UnknownError';
      this.logger.error(JSON.stringify({ requestId, statusCode: result.statusCode, code: result.code, errorType }));
    }
    response.status(result.statusCode).json({ ...result, requestId });
  }
}
