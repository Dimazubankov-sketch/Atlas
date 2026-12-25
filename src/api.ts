import {account,cloud} from "./cloud"
import { ErrorCode, type ApiError, type UserDto } from "@atlas/shared";
import { useQuery, type QueryClient } from "@tanstack/react-query";

export class ApiFailure extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly status: number,
    readonly fields: string[] = [],
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export const SIGNED_OUT_EVENT = "atlas:signed-out";

export async function api<T>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
  opts: { keepalive?: boolean } = {},
): Promise<T> {
  if(account) return cloud(path,body??(method==="GET"?undefined:{}),method)
  if (import.meta.env.VITE_LOCAL)
    return (await import("./local")).local(method, path, body) as T;
  const res = await fetch(`/api${path}`, {
    method,
    // keepalive: the request is finished even if the page is closed or reloaded meanwhile (small saves).
    keepalive: opts.keepalive,
    headers:
      body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as
    (T & Partial<ApiError>) | null;
  if (!res.ok || !json) {
    const details = json?.error?.details ?? {};
    const code = json?.error?.code ?? ErrorCode.Internal;
    throw new ApiFailure(
      code,
      res.status,
      Array.isArray(details.fields) ? details.fields : [],
      details,
    );
  }
  return json;
}

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  VALIDATION: "Проверьте заполнение полей.",
  UNAUTHORIZED: "Сеанс завершён. Войдите снова.",
  USERNAME_TAKEN: "Это имя пользователя уже занято.",
  RATE_LIMITED: "Слишком много попыток. Подождите минуту и повторите.",
  NOT_FOUND: "Не найдено. Возможно, проект удалён.",
  CHANGE_REFUSED: "Изменения не приняты.",
  BRANCH_CONFLICT: "Ветка задачи изменилась вне Atlas. Проверьте её на GitHub.",
  GITHUB_WRITE_FORBIDDEN:
    "У приложения Atlas на GitHub нет права записи в этот репозиторий. Его выдаёт владелец в настройках приложения на GitHub.",
  TASK_TRANSITION: "Задача уже в другом состоянии. Обновите страницу.",
  AGENT_TOKENS_LIMIT:
    "Слишком много действующих ключей агентов. Отзовите ненужные.",
  CONFIRMATION_MISMATCH: "Название введено неверно.",
  GITHUB_NOT_CONFIGURED: "GitHub пока не настроен на этом сервере Atlas.",
  GITHUB_NOT_CONNECTED: "Сначала подключите GitHub.",
  GITHUB_REAUTH:
    "GitHub больше не принимает доступ Atlas. Подключите GitHub заново.",
  GITHUB_ACCOUNT_IN_USE:
    "Этот аккаунт GitHub уже подключён к другому аккаунту Atlas.",
  GITHUB_CANCELLED: "Подключение отменено на GitHub.",
  GITHUB_STATE:
    "Ссылка подключения устарела. Нажмите «Подключить GitHub» ещё раз.",
  GITHUB_UNAVAILABLE: "GitHub сейчас не отвечает. Повторите чуть позже.",
  GITHUB_RATE_LIMITED:
    "GitHub временно ограничил число запросов. Повторите через несколько минут.",
  REPO_NOT_ACCESSIBLE:
    "Нет доступа к репозиторию. Проверьте, что приложение Atlas на GitHub может его читать.",
  BRANCH_NOT_FOUND: "Ветка не найдена в репозитории.",
  SOURCE_EXISTS: "К проекту уже подключён репозиторий.",
  IMPORT_IN_PROGRESS: "Импорт уже идёт. Дождитесь окончания.",
};

/** Text for an error code that arrived without a request (redirect parameter, stored import error). */
export const codeText = (code: string | null | undefined) =>
  (code && MESSAGES[code as ErrorCode]) ||
  "Что-то пошло не так. Попробуйте ещё раз.";

export const errorText = (err: unknown) =>
  (err instanceof ApiFailure && MESSAGES[err.code]) ||
  "Что-то пошло не так. Попробуйте ещё раз.";

/** The signed-in user, or null for a guest. */
export const useMe = () =>
  useQuery({
    queryKey: ["me"],
    queryFn: () =>
      api<{ user: UserDto }>("GET", "/me").then(
        (r) => r.user,
        (err) => {
          if (err instanceof ApiFailure && err.status === 401) return null;
          throw err;
        },
      ),
  });

/** Forget everything cached for the previous user; keep the "me" query alive so guests are not re-fetched. */
export function signedOut(qc: QueryClient) {
  qc.setQueryData(["me"], null);
  qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
}

/** What the server says about itself. `preview`: a closed test environment (docs/PREVIEW.md). */
export const useServerInfo = () =>
  useQuery({
    queryKey: ["health"],
    queryFn: () =>
      api<{ ok: boolean; revision: string; preview: boolean }>(
        "GET",
        "/health",
      ),
    staleTime: Infinity,
  });
