import type { ProjectDto } from "@atlas/shared";
import { RiAddLine, RiGitRepositoryLine, RiServerLine, RiTeamLine } from "@remixicon/react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, errorText } from "./api";
import { TestModeNotice, useGithubStatus } from "./github-page";
import { PageTitle } from "./pages";
import { StorageBadge } from "./project-pages";
import { Alert, Card } from "./ui";

/**
 * AtlasHub: Atlas's own place for repositories, projects, code and, later, the developer community.
 * Today it lists the code sources of the user's projects and says plainly where each one is stored:
 * imported repositories stay on GitHub, AtlasHub keeps their structure. Own Git hosting is a later stage.
 */
export function HubPage() {
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api<{ projects: ProjectDto[] }>("GET", "/projects").then((r) => r.projects) });
  const github = useGithubStatus();
  const sourced = projects.data?.filter((p) => p.source) ?? [];

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <PageTitle title="AtlasHub" subtitle="Репозитории, проекты и код в Atlas." />
        <Link to="/projects/new" className="mb-6 inline-flex h-11 items-center gap-2 rounded-control bg-brand px-5 text-[15px] font-semibold text-white shadow-[0_6px_16px_rgb(117_36_245/0.28)] hover:bg-brand-strong">
          <RiAddLine size={20} aria-hidden />
          Новый проект
        </Link>
      </div>
      <div className="space-y-5">
        <TestModeNotice status={github.data} />
        {projects.isError && <Alert>{errorText(projects.error)}</Alert>}
        <Card title="Репозитории" description="Источники кода ваших проектов и место, где каждый из них хранится.">
          {projects.data && sourced.length === 0 && (
            <div className="rounded-control border border-dashed border-brand-tint bg-brand-wash px-4 py-8 text-center text-sm text-muted">
              Репозиториев пока нет. <Link to="/projects/new" className="font-semibold text-brand hover:underline">Создайте проект</Link> и импортируйте в него
              существующий репозиторий.
            </div>
          )}
          <ul className="divide-y divide-line">
            {sourced.map((p) => (
              <li key={p.id}>
                <Link to={`/projects/${p.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-3 hover:text-brand">
                  <RiGitRepositoryLine size={20} className="shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold">{p.source!.fullName}</span>
                    <span className="block truncate text-sm text-muted">проект «{p.name}»</span>
                  </span>
                  <StorageBadge />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        <div className="grid gap-5 lg:grid-cols-2">
          <Card title="Размещение в AtlasHub" description="Собственное хранение Git-репозиториев.">
            <div className="flex gap-3">
              <RiServerLine size={22} className="mt-0.5 shrink-0 text-brand-soft" aria-hidden />
              <p className="text-[15px] text-muted">
                Пока AtlasHub не хранит код у себя. Импортированный репозиторий остаётся там, где размещён, а AtlasHub сохраняет его структуру и сведения о нём. Собственный
                Git-хостинг появится на одном из следующих этапов.
              </p>
            </div>
          </Card>
          <Card title="Сообщество" description="Публичные проекты, звёзды и форки.">
            <div className="flex gap-3">
              <RiTeamLine size={22} className="mt-0.5 shrink-0 text-brand-soft" aria-hidden />
              <p className="text-[15px] text-muted">Каталог проектов и сообщество разработчиков запланированы на этап 11.</p>
            </div>
          </Card>
        </div>
        <p className="text-sm text-muted">
          Импорт из внешних сервисов настраивается в{" "}
          <Link to="/settings/integrations" className="font-semibold text-brand hover:underline">
            настройках интеграций
          </Link>
          .
        </p>
      </div>
    </>
  );
}
