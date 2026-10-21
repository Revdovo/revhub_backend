export type ApiErrorCode = 'VALIDATION' | 'NOT_FOUND' | 'FORBIDDEN' | 'CONFLICT' | 'UNAVAILABLE' | 'TEMPORARY';

export interface ApiError {
  statusCode: number;
  code: ApiErrorCode;
  message: string;
  fieldErrors?: Record<string, string[]>;
  requestId: string;
}

export interface SafeError extends Error {
  code?: string;
  status?: number;
  statusCode?: number;
}
