import { z } from "zod";

/** Machine-readable error codes: the web app maps them to Russian messages. */
export const ErrorCode = {
  Validation: "VALIDATION",
  Unauthorized: "UNAUTHORIZED",
  InvalidCredentials: "INVALID_CREDENTIALS",
  UsernameTaken: "USERNAME_TAKEN",
  WeakPassword: "WEAK_PASSWORD",
  RateLimited: "RATE_LIMITED",
  AccountLocked: "ACCOUNT_LOCKED",
  BadOrigin: "BAD_ORIGIN",
  NotFound: "NOT_FOUND",
  Internal: "INTERNAL",
  ConfirmationMismatch: "CONFIRMATION_MISMATCH",
  GithubNotConfigured: "GITHUB_NOT_CONFIGURED",
  GithubNotConnected: "GITHUB_NOT_CONNECTED",
  GithubReauth: "GITHUB_REAUTH",
  GithubCancelled: "GITHUB_CANCELLED",
  GithubState: "GITHUB_STATE",
  GithubAccountInUse: "GITHUB_ACCOUNT_IN_USE",
  GithubUnavailable: "GITHUB_UNAVAILABLE",
  GithubRateLimited: "GITHUB_RATE_LIMITED",
  RepoNotAccessible: "REPO_NOT_ACCESSIBLE",
  BranchNotFound: "BRANCH_NOT_FOUND",
  SourceExists: "SOURCE_EXISTS",
  ImportInProgress: "IMPORT_IN_PROGRESS",
    StepUpRequired: "STEP_UP_REQUIRED",
  AgentTokensLimit: "AGENT_TOKENS_LIMIT",
  TaskTransition: "TASK_TRANSITION",
  ChangeRefused: "CHANGE_REFUSED",
  BranchConflict: "BRANCH_CONFLICT",
  GithubWriteForbidden: "GITHUB_WRITE_FORBIDDEN",
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

const displayName = z.string().trim().min(1).max(60);
export const updateProfileSchema = z.object({
  displayName,
  bio: z.string().trim().max(300),
});


export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export interface UserDto {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  createdAt: string;
}

export interface SessionDto {
  id: string;
  current: boolean;
  userAgent: string | null;
  ip: string | null;
  createdAt: string;
  lastSeenAt: string;
}

export interface SecurityEventDto {
  id: string;
  type: string;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface ApiError {
  error: { code: ErrorCode; message: string; details?: Record<string, unknown> };
}

export * from "./projects";

export * from "./map";
export * from "./architecture";
export * from "./agents";
export * from "./tasks";
