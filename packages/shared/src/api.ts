export interface ApiMeta {
  page?: number;
  pageSize?: number;
  total?: number;
  [key: string]: unknown;
}

export interface ApiSuccess<T> {
  data: T;
  meta?: ApiMeta;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export const ERROR_CODES = {
  VALIDATION: "VALIDATION_ERROR",
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  CONFLICT: "CONFLICT",
  RATE_LIMITED: "RATE_LIMITED",
  CSRF: "CSRF_INVALID",
  PROVIDER: "PROVIDER_ERROR",
  PROVIDER_AUTH: "PROVIDER_AUTH_ERROR",
  PROVIDER_PERMISSION: "PROVIDER_PERMISSION_ERROR",
  PROVIDER_RATE_LIMIT: "PROVIDER_RATE_LIMIT",
  SAFETY_BLOCKED: "SAFETY_BLOCKED",
  CONFIRMATION_REQUIRED: "CONFIRMATION_REQUIRED",
  KILL_SWITCH: "AUTOMATION_KILL_SWITCH_ACTIVE",
  NOT_SUPPORTED: "NOT_SUPPORTED",
  INTERNAL: "INTERNAL_ERROR",
  CONFIG: "CONFIGURATION_ERROR",
} as const;
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode | string,
    message: string,
    public readonly statusCode = 400,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const notFound = (what: string) => new AppError(ERROR_CODES.NOT_FOUND, `${what} not found`, 404);
export const badRequest = (message: string, details?: unknown) => new AppError(ERROR_CODES.VALIDATION, message, 400, details);
export const notSupported = (message: string) => new AppError(ERROR_CODES.NOT_SUPPORTED, message, 422);
