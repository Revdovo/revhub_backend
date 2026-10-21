import type { ApiErrorCode, SafeError } from './api-error';

export interface ApiErrorMapping {
  statusCode: number;
  code: ApiErrorCode;
  message: string;
}

const mappings: Record<ApiErrorCode, ApiErrorMapping> = {
  VALIDATION: { statusCode: 400, code: 'VALIDATION', message: 'The request is invalid.' },
  NOT_FOUND: { statusCode: 404, code: 'NOT_FOUND', message: 'The requested resource was not found.' },
  FORBIDDEN: { statusCode: 403, code: 'FORBIDDEN', message: 'You are not allowed to perform this action.' },
  CONFLICT: { statusCode: 409, code: 'CONFLICT', message: 'The request conflicts with the current resource state.' },
  UNAVAILABLE: { statusCode: 503, code: 'UNAVAILABLE', message: 'The service is temporarily unavailable.' },
  TEMPORARY: { statusCode: 503, code: 'TEMPORARY', message: 'The operation could not be completed. Please retry.' },
};

export function toApiError(error: SafeError | null | undefined): ApiErrorMapping {
  const sqlState = typeof error?.code === 'string' ? error.code : '';
  if (sqlState === 'P0002' || sqlState === '02000') return mappings.NOT_FOUND;
  if (sqlState === '42501' || sqlState === '28000') return mappings.FORBIDDEN;
  if (sqlState === '22023' || sqlState.startsWith('22') || sqlState === '23514') return mappings.VALIDATION;
  if (sqlState === 'P0001' || sqlState === '23505' || sqlState === '23503' || sqlState.startsWith('23')) return mappings.CONFLICT;
  if (sqlState.startsWith('08') || sqlState === '40001' || sqlState === '40P01' || sqlState === '55P03') return mappings.TEMPORARY;
  if (sqlState.startsWith('57') || sqlState === '53300' || sqlState === '53400') return mappings.UNAVAILABLE;
  return mappings.UNAVAILABLE;
}
