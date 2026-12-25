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

export function HomePage({ user }: { user: UserDto }) {
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () =>
      api<{ projects: ProjectDto[] }>("GET", "/projects").then(
        (r) => r.projects,
      ),
  });
  return (
    <>
      <PageTitle
        title={`Здравствуйте, ${user.displayName}`}
        subtitle={
          import.meta.env.VITE_LOCAL
            ? "Предпросмотр Atlas · Изменения сохраняются в этом браузере."
            : "Ваше рабочее пространство Atlas"
        }
      />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card
          title="Проекты"
          action={
            <Link
              to="/projects/new"
              className="text-sm font-semibold text-brand hover:underline"
            >
              Создать
            </Link>
          }
        >
          {projects.data?.length === 0 && (
            <div className="rounded-control border border-dashed border-brand-tint bg-brand-wash px-4 py-8 text-center text-sm text-muted">
              Проектов пока нет.{" "}
              <Link
                to="/projects/new"
                className="font-semibold text-brand hover:underline"
              >
                Создайте первый
              </Link>{" "}
              и подключите репозиторий GitHub.
            </div>
          )}
          <ul className="divide-y divide-line">
            {projects.data?.slice(0, 5).map((p) => (
              <li key={p.id}>
                <Link
                  to={`/projects/${p.id}`}
                  className="flex items-center justify-between gap-3 py-2.5 hover:text-brand"
                >
                  <span className="truncate text-[15px] font-semibold">
                    {p.name}
                  </span>
                  <span className="truncate text-sm text-muted">
                    {p.source?.fullName ?? "без репозитория"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {(projects.data?.length ?? 0) > 5 && (
            <Link
              to="/projects"
              className="mt-2 inline-block text-sm font-semibold text-brand hover:underline"
            >
              Все проекты →
            </Link>
          )}
        </Card>
        <Card title="Быстрый доступ">
          {[
            ["/map", "Карта проекта"],
            ["/code", "Исходный код"],
            ["/tasks", "Задачи"],
            ["/agents", "Агенты"],
          ].map(([url, title]) => (
            <Link
              key={url}
              to={url!}
              className="flex justify-between border-b border-line py-3 font-semibold hover:text-brand"
            >
              {title}
              <span className="text-brand">→</span>
            </Link>
          ))}
        </Card>
      </div>
    </>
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
      <PageTitle title="Профиль" />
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
        <Card
          title="Данные профиля"
          description="Проекты, избранное и активность появятся в профиле на следующих этапах."
        >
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

export function SettingsPage({ user }: { user: UserDto }) {
  return (
    <>
      <PageTitle title="Настройки" />
      <Card title="Рабочее пространство">
        <div className="grid gap-4 text-brand font-semibold">
          <Link to="/profile">Профиль · {user.displayName}</Link>
          <Link to="/settings/integrations">Интеграции · GitHub</Link>
        </div>
      </Card>
    </>
  );
}
