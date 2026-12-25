import { ErrorCode } from "@atlas/shared";

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly status: number,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const fail = (code: ErrorCode, status: number, message: string, details?: Record<string, unknown>) =>
  new AppError(code, status, message, details);

export const unauthorized = () => fail(ErrorCode.Unauthorized, 401, "Sign in required.");
