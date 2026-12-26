import {
  PASSWORD_MIN,
  type ProjectDto,
  type SecurityEventDto,
  type SessionDto,
  type UserDto,
} from "@atlas/shared";
import {
  RiCheckboxCircleFill,
  RiComputerLine,
  RiSmartphoneLine,
} from "@remixicon/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiFailure, errorText, signedOut } from "./api";
import { Alert, Avatar, Button, Card, Field } from "./ui";

export const date = (iso: string) =>
  new Date(iso).toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
export const value = (e: FormEvent<HTMLFormElement>) =>
  Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;

export function PageTitle({
  title,
  subtitle,
}: {
  title: string;
  subtitle?: string;
}) {
  return (
    <div className="mb-6">
      <h1 className="text-2xl font-bold md:text-[28px]">{title}</h1>
      {subtitle && <p className="mt-1 text-muted">{subtitle}</p>}
    </div>
  );
}

export function ProfilePage({ user }: { user: UserDto }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body: Record<string, string>) =>
      api<{ user: UserDto }>("PATCH", "/me", body),
    onSuccess: ({ user }) => qc.setQueryData(["me"], user),
  });
  return (
    <>
      <Link to="/profile" className="text-brand">
        ← Моя страница
      </Link>
      <PageTitle title="Редактировать профиль" />
      <div className="space-y-5">
        <Card>
          <div className="flex flex-wrap items-center gap-5">
            <Avatar name={user.displayName} size={84} />
            <div className="min-w-0">
              <p className="truncate text-2xl font-bold">{user.displayName}</p>
              <p className="text-muted">@{user.username}</p>
              {user.bio && (
                <p className="mt-2 max-w-prose whitespace-pre-line text-[15px]">
                  {user.bio}
                </p>
              )}
              <p className="mt-2 text-sm text-faint">
                В Atlas с {date(user.createdAt)}
              </p>
            </div>
          </div>
        </Card>
        <Card title="Данные профиля">
          <form
            className="max-w-md space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate(value(e));
            }}
          >
            {save.isError && <Alert>{errorText(save.error)}</Alert>}
            {save.isSuccess && <Alert tone="success">Профиль сохранён.</Alert>}
            <Field
              label="Имя"
              name="displayName"
              defaultValue={user.displayName}
              required
              maxLength={60}
            />
            <div>
              <label
                htmlFor="bio"
                className="mb-1.5 block text-sm font-semibold"
              >
                О себе
              </label>
              <textarea
                id="bio"
                name="bio"
                defaultValue={user.bio}
                maxLength={300}
                rows={3}
                className="w-full rounded-control border border-line px-3.5 py-2.5 text-[15px] outline-none focus:border-brand focus:ring-4 focus:ring-brand-tint/70"
              />
            </div>
            <Field
              label="Имя пользователя"
              value={`@${user.username}`}
              readOnly
              disabled
              hint="Пока не меняется."
            />

            <Button type="submit" loading={save.isPending}>
              Сохранить
            </Button>
          </form>
        </Card>
      </div>
    </>
  );
}

import { account, cloud } from "./cloud";
function Sessions() {
  const query = useQuery({
    queryKey: ["sessions"],
    queryFn: () => cloud("/sessions"),
  });
  const close = useMutation({
    mutationFn: () => cloud("/sessions", {}, "DELETE"),
    onSuccess: () => query.refetch(),
  });
  return (
    <Card title="Безопасность">
      <p className="text-muted mb-3">
        {query.isError
          ? "Не удалось проверить сеансы"
          : query.data
            ? "Других активных сеансов · " + query.data.others
            : "Проверка сеансов…"}
      </p>
      {!!query.data?.others && (
        <button
          className="glass px-4 py-2"
          disabled={close.isPending}
          onClick={() => close.mutate()}
        >
          Завершить другие сеансы
        </button>
      )}
      {close.isError && <p>Не удалось завершить сеансы</p>}
      <Link to="/agents" className="block text-brand font-bold mt-3">
        Проверить ключи агентов →
      </Link>
    </Card>
  );
}
export function SettingsPage({ user }: { user: UserDto }) {
  return (
    <>
      <PageTitle title="Настройки" />
      {account && (
        <div className="mb-4">
          <Sessions />
        </div>
      )}
      <Card title="Рабочее пространство">
        <div className="grid gap-4 text-brand font-semibold">
          <Link to="/profile">Профиль · {user.displayName}</Link>
          <Link to="/mods">Моды и оформление</Link>
          <Link to="/settings/integrations">Интеграции · GitHub</Link>
        </div>
      </Card>
    </>
  );
}
