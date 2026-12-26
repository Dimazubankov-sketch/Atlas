import {HistoryPanel} from "./history"
import {account} from "./cloud"
import type { FileEntryDto, GithubRepoDto, ProjectDto, SourceDto } from "@atlas/shared";
import {
  RiAddLine,
  RiArrowDownSLine,
  RiArrowRightSLine,
  RiExternalLinkLine,
  RiFileLine,
  RiFolder3Fill,
  RiGitBranchLine,
  RiGithubFill,
  RiGlobalLine,
  RiLock2Line,
  RiNodeTree,
  RiRefreshLine,
  RiSearchLine,
} from "@remixicon/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { Link, NavLink, Navigate, useNavigate, useParams } from "react-router-dom";
import { api, codeText, errorText } from "./api";
import { ConnectGithubCard, GithubReturnNotice, TestModeNotice, useGithubStatus } from "./github-page";
import { PageTitle, dateTime, value } from "./pages";
import { useStepUp } from "./step-up";
import { Alert, Button, Card, Field, cx } from "./ui";

// ── data ──

const useProjects = () => useQuery({ queryKey: ["projects"], queryFn: () => api<{ projects: ProjectDto[] }>("GET", "/projects").then((r) => r.projects) });

/** Polls while an import runs, so the page follows it without a reload. */
export const useProject = (id: string) =>
  useQuery({
    queryKey: ["projects", id],
    queryFn: () => api<{ project: ProjectDto }>("GET", `/projects/${id}`).then((r) => r.project),
    refetchInterval: (q) => (q.state.data?.source?.status === "importing" ? 1500 : false),
  });

export const useFiles = (id: string, source: SourceDto | null | undefined) =>
  useQuery({
    // Keyed by commit: the tree is fetched again only when an import brought a new one.
    queryKey: ["projects", id, "files", source?.headSha, source?.lastSyncedAt],
    queryFn: () => api<{ files: FileEntryDto[] }>("GET", `/projects/${id}/files`).then((r) => r.files),
    enabled: !!source,
  });

const kb = (bytes: number | null) =>
  bytes === null ? "" : bytes < 1024 ? `${bytes} Б` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} КБ` : `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
const plural = (n: number, one: string, few: string, many: string) => {
  const m10 = n % 10, m100 = n % 100;
  return `${n.toLocaleString("ru-RU")} ${m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many}`;
};

function Visibility({ v }: { v: ProjectDto["visibility"] }) {
  const Icon = v === "private" ? RiLock2Line : RiGlobalLine;
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-xs font-semibold text-muted">
      <Icon size={13} aria-hidden />
      {v === "private" ? "Приватный" : "Публичный"}
    </span>
  );
}

/** Where the code physically is. Imported repositories stay on GitHub; AtlasHub keeps their structure only. */
export function StorageBadge() {
  return (
    <span
      title="Репозиторий размещён на GitHub. AtlasHub хранит его структуру и сведения о нём, но не код."
      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line px-2 py-0.5 text-xs font-semibold text-muted"
    >
      <RiGithubFill size={13} aria-hidden />
      Хранится на GitHub
    </span>
  );
}

const STATUS: Record<SourceDto["status"], { label: string; cls: string }> = {
  pending: { label: "ожидает импорта", cls: "bg-brand-wash text-muted" },
  importing: { label: "идёт импорт…", cls: "bg-brand-tint/70 text-brand" },
  ready: { label: "импортирован", cls: "bg-success-wash text-success" },
  failed: { label: "ошибка импорта", cls: "bg-danger-wash text-danger" },
};
function SourceStatus({ s }: { s: SourceDto }) {
  return <span className={cx("rounded-full px-2.5 py-1 text-xs font-semibold", STATUS[s.status].cls)}>{STATUS[s.status].label}</span>;
}

// ── Мои проекты ──

export function ProjectsPage() {
  const projects = useProjects();
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold md:text-[28px]">Мои проекты</h1>
          <p className="mt-1 text-muted">Здесь собраны ваши открытые и приватные репозитории.</p>
          {import.meta.env.VITE_LOCAL && <Link to="/showcase" className="text-sm text-brand font-semibold hover:underline">Посмотреть 3D-карту Atlas ↗</Link>}
        </div>
        <Link to="/projects/new" className="inline-flex h-11 items-center gap-2 rounded-control bg-brand px-5 text-[15px] font-semibold text-white shadow-[0_6px_16px_rgb(117_36_245/0.28)] hover:bg-brand-strong">
          <RiAddLine size={20} aria-hidden />
          Создать проект
        </Link>
      </div>
      {projects.isError && <Alert>{errorText(projects.error)}</Alert>}
      {projects.data?.length === 0 && (
        <div className="rounded-card border border-dashed border-brand-tint bg-brand-wash px-6 py-12 text-center">
          <RiNodeTree size={36} className="mx-auto text-brand-soft" aria-hidden />
          <p className="mt-3 text-[17px] font-bold">Проектов пока нет</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted">Создайте репозиторий и загрузите исходники в аккаунте Atlas.</p>
        </div>
      )}
      <ul className="grid gap-4 sm:grid-cols-2">
        {projects.data?.map((p) => (
          <li key={p.id}>
            <Link to={`/projects/${p.id}${p.source?"/map":"/book"}`} className="block h-full rounded-card border border-line bg-white p-5 shadow-card transition-colors hover:border-brand-soft">
              <div className="flex items-start justify-between gap-3">
                <p className="truncate text-[17px] font-bold">{p.name}</p>
                <Visibility v={p.visibility} />
              </div>
              {p.description && <p className="mt-1 line-clamp-2 text-sm text-muted">{p.description}</p>}
              <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
                {p.source ? (
                  <>
                    <span className="truncate font-medium">{p.source.fullName}</span>
                    {account?<span>Хранится в Atlas</span>:<StorageBadge />}
                    <SourceStatus s={p.source} />
                  </>
                ) : (
                  <span className="text-faint">Источник кода не подключён</span>
                )}
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

// ── Создать проект / настройки: одна форма ──

function ProjectForm({ initial, submit, pending, error, label }: { initial?: ProjectDto; submit: (v: Record<string, string>) => void; pending: boolean; error: unknown; label: string }) {
  const [open,setOpen]=useState(initial?.visibility==="public")
  return (
    <form
      className="max-w-lg space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit(value(e));
      }}
    >
      {error ? <Alert>{errorText(error)}</Alert> : null}
      <Field label="Название" name="name" defaultValue={initial?.name} required maxLength={80} autoFocus={!initial} />
      <div>
        <label htmlFor="description" className="mb-1.5 block text-sm font-semibold">
          Описание
        </label>
        <textarea
          id="description"
          name="description"
          defaultValue={initial?.description}
          maxLength={500}
          rows={3}
          className="w-full rounded-control border border-line px-3.5 py-2.5 text-[15px] outline-none focus:border-brand focus:ring-4 focus:ring-brand-tint/70"
        />
      </div>
      <fieldset>
        <legend className="mb-1.5 text-sm font-semibold">Приватность</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {(
            [
              ["private", "Приватный", "Видите только вы.", RiLock2Line],
              ["public", "Публичный", "В аккаунте Atlas проект доступен другим участникам, включая исходники основной ветки.", RiGlobalLine],
            ] as const
          ).map(([v, title, hint, Icon]) => (
            <label key={v} className="flex cursor-pointer gap-3 rounded-control border border-line p-3 has-checked:border-brand has-checked:bg-brand-wash">
              <input type="radio" name="visibility" onChange={()=>setOpen(v==="public")} value={v} defaultChecked={(initial?.visibility ?? "private") === v} className="mt-1 accent-brand" />
              <span>
                <span className="flex items-center gap-1.5 font-semibold">
                  <Icon size={16} aria-hidden />
                  {title}
                </span>
                <span className="mt-0.5 block text-[13px] text-muted">{hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {account&&open&&<div className="rounded-2xl bg-brand-wash p-4 text-sm leading-6"><label><input type="checkbox" className="mr-2 accent-brand" name="rights" value="CC0" required={initial?.visibility!=="public"} defaultChecked={!!(initial as any)?.cc0}/>Я вправе опубликовать этот проект и передаю свои материалы под CC0. Их можно копировать, изменять и использовать в коммерческих целях. Отозвать это разрешение нельзя. За публикацию отвечаю я.</label><p className="mt-2">Условия сторонних материалов сохраняются. <a className="text-brand underline" href="https://creativecommons.org/publicdomain/zero/1.0/deed.ru" target="_blank" rel="noreferrer">CC0 1.0</a></p></div>}
      <Button type="submit" loading={pending}>
        {label}
      </Button>
    </form>
  );
}

export function NewProjectPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const create = useMutation({
    mutationFn: (v: Record<string, string>) => api<{ project: ProjectDto }>("POST", "/projects", v),
    onSuccess: ({ project }) => {
      qc.invalidateQueries({ queryKey: ["projects"] });
      navigate(`/projects/${project.id}${import.meta.env.VITE_LOCAL ? "" : "/import"}`);
    },
  });
  return (
    <>
      {import.meta.env.VITE_LOCAL&&!account&&<Link className="block mb-4 font-bold text-brand" to="/access">Войти для загрузки ZIP и публикации →</Link>}
      <PageTitle title="Создать проект" subtitle={account?"Проект сохранится в аккаунте Atlas.":import.meta.env.VITE_LOCAL ? "Гостевой проект сохранится в этом браузере. Для синхронизации войди через меню." : "Следующим шагом подключите к нему репозиторий GitHub."} />
      <Card>
        <ProjectForm submit={create.mutate} pending={create.isPending} error={create.error} label="Создать проект" />
      </Card>
    </>
  );
}

// ── Проект: общая рамка с вкладками ──

export function ProjectFrame({ id, children }: { id: string; children: (p: ProjectDto) => ReactNode }) {
  const project = useProject(id);
  if (project.isPending) return <p className="text-muted">Загрузка…</p>;
  if (project.isError) return <Alert>{errorText(project.error)}</Alert>;
  const p = project.data;
  const tab = (to: string, label: string) => (
    <NavLink
      to={to}
      end
      className={({ isActive }) => cx("whitespace-nowrap border-b-2 px-1 pb-2.5 text-[15px] font-semibold", isActive ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink")}
    >
      {label}
    </NavLink>
  );
  return (
    <>
      <div className="mb-5">
        <Link to="/projects" className="text-sm font-semibold text-muted hover:text-brand">
          ← Мои проекты
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="min-w-0 truncate text-2xl font-bold md:text-[28px]">{p.name}</h1>
          <Visibility v={p.visibility} />
        </div>
        {p.description && <p className="mt-1 max-w-prose text-muted">{p.description}</p>}
      </div>
      <nav aria-label="Разделы проекта" className="mb-6 flex gap-6 overflow-x-auto border-b border-line">
        {tab(`/projects/${id}`, account?"Изменения":"Обзор")}
        {account&&tab(`/projects/${id}/materials`, "Материалы")}
        {account&&tab(`/projects/${id}/release`, "Публикация")}
        {!account&&tab(`/projects/${id}/files`, "Структура файлов")}
        {tab(`/projects/${id}/book`, "Блокнот")}
        {tab(`/projects/${id}/docs`, "Документы")}
        {tab(`/projects/${id}/map`, "Карта")}
        {tab(`/projects/${id}/settings`, "Настройки")}
      </nav>
      {children(p)}
    </>
  );
}

const useProjectId = () => useParams().id!;

// ── Обзор проекта ──

function Languages({ languages }: { languages: Record<string, number> }) {
  const entries = Object.entries(languages).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((n, [, b]) => n + b, 0);
  if (!total) return <p className="text-sm text-muted">GitHub не определил языки.</p>;
  const COLORS = ["#7524F5", "#B985F8", "#0E9F4F", "#E0A100", "#D92D4B", "#3B82F6", "#A9A2BD"];
  const top = entries.slice(0, 6);
  const rest = total - top.reduce((n, [, b]) => n + b, 0);
  const parts = rest > 0 ? [...top, ["Другие", rest] as [string, number]] : top;
  return (
    <>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-line" role="img" aria-label="Доли языков">
        {parts.map(([name, bytes], i) => (
          <span key={name} style={{ width: `${(bytes / total) * 100}%`, background: COLORS[i % COLORS.length] }} />
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
        {parts.map(([name, bytes], i) => (
          <li key={name} className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: COLORS[i % COLORS.length] }} aria-hidden />
            <span className="font-semibold">{name}</span>
            <span className="text-muted">{((bytes / total) * 100).toFixed(1)}%</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function SyncButton({ p }: { p: ProjectDto }) {
  if (import.meta.env.VITE_LOCAL) return <span className="text-xs text-muted">Снимок сборки</span>;
  const qc = useQueryClient();
  const sync = useMutation({
    mutationFn: () => api("POST", `/projects/${p.id}/sync`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["projects", p.id] }),
  });
  return (
    <div className="flex flex-col items-end gap-2">
      <Button variant="secondary" className="h-9 px-3.5 text-sm" loading={sync.isPending || p.source?.status === "importing"} onClick={() => sync.mutate()}>
        <RiRefreshLine size={16} aria-hidden />
        Обновить
      </Button>
      {sync.isError && <span className="text-[13px] text-danger">{errorText(sync.error)}</span>}
    </div>
  );
}

export function ProjectOverviewPage() {
  const id = useProjectId();
  const github = useGithubStatus();
  return (
    <ProjectFrame id={id}>
      {(p) => {
        if(account)return <HistoryPanel id={id}/>;
        const s = p.source;
        if (!s) {
          if(import.meta.env.VITE_LOCAL) return <Card title="Гостевой проект" description="Загрузка ZIP, история версий и публикация доступны в аккаунте. Гостевые проекты останутся на этом устройстве."><Link className="block mb-3 font-bold text-brand" to="/access">Войти или зарегистрироваться →</Link><Link className="font-semibold text-brand" to={`/tasks/new?project=${p.id}`}>Создать задачу</Link></Card>;
          return (
            <Card title="Источник кода не подключён" description="Импортируйте существующий репозиторий, чтобы увидеть структуру проекта.">
              <Link to={`/projects/${p.id}/import`} className="inline-flex h-11 items-center gap-2 rounded-control bg-brand px-5 text-[15px] font-semibold text-white hover:bg-brand-strong">
                <RiGithubFill size={20} aria-hidden />
                Импортировать из GitHub
              </Link>
            </Card>
          );
        }
        return (
          <div className="space-y-5">
            <TestModeNotice status={github.data} />
            <Card title="Источник кода" action={<SyncButton p={p} />}>
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <a href={s.htmlUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-[17px] font-bold hover:text-brand">
                    <RiGithubFill size={20} aria-hidden />
                    {s.fullName}
                    <RiExternalLinkLine size={15} className="text-muted" aria-hidden />
                  </a>
                  {s.private && <span className="rounded-full border border-line px-2 py-0.5 text-xs font-semibold text-muted">private</span>}
                  <SourceStatus s={s} />
                </div>
                <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
                  {account?<span>Хранится в Atlas</span>:<StorageBadge />}
                  Код остаётся на GitHub. В AtlasHub сохранены структура и сведения о репозитории.
                </p>
                {s.description && <p className="text-[15px] text-muted">{s.description}</p>}
                {s.status === "failed" && <Alert>{codeText(s.error)} Показана структура из последнего удачного импорта.</Alert>}
                {s.status === "importing" && <Alert tone="info">Читаем репозиторий на GitHub. Страница обновится сама.</Alert>}
                {s.truncated && <Alert tone="info">Репозиторий очень большой: GitHub отдал только часть дерева файлов.</Alert>}
                <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                  <Meta label="Ветка">
                    <span className="inline-flex items-center gap-1">
                      <RiGitBranchLine size={15} aria-hidden />
                      {s.branch}
                      {s.branch === s.defaultBranch && <span className="text-muted">(основная)</span>}
                    </span>
                  </Meta>
                  <Meta label="Коммит">{s.headSha ? <code className="font-mono">{s.headSha.slice(0, 7)}</code> : "—"}</Meta>
                  <Meta label="Файлов и папок">
                    {plural(s.fileCount, "файл", "файла", "файлов")}, {plural(s.dirCount, "папка", "папки", "папок")}
                  </Meta>
                  <Meta label="Размер репозитория на GitHub">{kb(s.sizeKb * 1024)}</Meta>
                  <Meta label="Последнее изменение на GitHub">{s.pushedAt ? dateTime(s.pushedAt) : "—"}</Meta>
                  <Meta label="Обновлено в AtlasHub">{s.lastSyncedAt ? dateTime(s.lastSyncedAt) : "ещё не импортирован"}</Meta>
                  {s.license && <Meta label="Лицензия">{s.license}</Meta>}
                </dl>
                {s.topics.length > 0 && (
                  <ul className="flex flex-wrap gap-1.5">
                    {s.topics.map((t) => (
                      <li key={t} className="rounded-full bg-brand-wash px-2.5 py-0.5 text-xs font-semibold text-brand">
                        {t}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Card>
            <Card title="Языки" description="По данным GitHub, в байтах кода.">
              <Languages languages={s.languages} />
            </Card>
            <Card title="Карта проекта" description="Посмотрите модули, связи и структуру файлов.">
              <Link to={`/projects/${p.id}/map`} className="text-[15px] font-semibold text-brand hover:underline">
                Открыть карту →
              </Link>
            </Card>
          </div>
        );
      }}
    </ProjectFrame>
  );
}

function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="mt-0.5 font-semibold">{children}</dd>
    </div>
  );
}

// ── Импорт проекта: подключение, выбор репозитория, ход импорта ──

export function ProjectImportPage() {
  const id = useProjectId();
  const qc = useQueryClient();
  const github = useGithubStatus();
  const project = useProject(id);
  const connected = github.data?.account?.status === "active";
  const repos = useQuery({
    queryKey: ["github", "repos"],
    queryFn: () => api<{ repos: GithubRepoDto[]; installations: { id: number; account: string; settingsUrl: string }[] }>("GET", "/github/repos"),
    enabled: connected,
  });
  const [query, setQuery] = useState("");
  const link = useMutation({
    mutationFn: (repoId: number) => api("POST", `/projects/${id}/source`, { repoId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["projects"] }),
  });

  if (project.isError) return <Alert>{errorText(project.error)}</Alert>;
  const p = project.data;
  const s = p?.source;
  const shown = repos.data?.repos.filter((r) => r.fullName.toLowerCase().includes(query.trim().toLowerCase())) ?? [];

  return (
    <>
      <PageTitle title="Импорт проекта" subtitle={p ? `Источник кода для проекта «${p.name}».` : undefined} />
      <div className="space-y-5">
        <TestModeNotice status={github.data} />
        <GithubReturnNotice />
        {s ? (
          <Card title={s.status === "ready" ? "Импорт завершён" : s.status === "failed" ? "Импорт не удался" : "Импорт"}>
            <div className="space-y-4">
              <p className="flex items-center gap-2 text-[15px] font-semibold">
                <RiGithubFill size={18} aria-hidden />
                {s.fullName}
                <SourceStatus s={s} />
              </p>
              {s.status === "importing" || s.status === "pending" ? (
                <div className="h-1.5 overflow-hidden rounded-full bg-brand-wash" role="progressbar" aria-label="Идёт импорт">
                  <div className="h-full w-1/3 animate-pulse rounded-full bg-brand" />
                </div>
              ) : null}
              {s.status === "ready" && (
                <p className="text-[15px] text-muted">
                  Найдено {plural(s.fileCount, "файл", "файла", "файлов")} в {plural(s.dirCount, "папке", "папках", "папках")}.
                </p>
              )}
              {s.status === "failed" && <Alert>{codeText(s.error)}</Alert>}
              {(s.status === "ready" || s.status === "failed") && (
                <div className="flex flex-wrap gap-3">
                  <Link to={`/projects/${id}`} className="inline-flex h-11 items-center rounded-control bg-brand px-5 text-[15px] font-semibold text-white hover:bg-brand-strong">
                    Открыть проект
                  </Link>
                  {s.status === "ready" && (
                    <Link to={`/projects/${id}/files`} className="inline-flex h-11 items-center rounded-control border border-line px-5 text-[15px] font-semibold hover:bg-brand-wash">
                      Структура файлов
                    </Link>
                  )}
                </div>
              )}
            </div>
          </Card>
        ) : !github.data || !connected ? (
          <ConnectGithubCard status={github.data} projectId={id} />
        ) : (
          <Card
            title="Выберите репозиторий на GitHub"
            description="Здесь только репозитории, к которым вы открыли доступ приложению Atlas на GitHub. Код останется на GitHub, AtlasHub сохранит его структуру."
          >
            <div className="space-y-4">
              {link.isError && <Alert>{errorText(link.error)}</Alert>}
              {repos.isError && <Alert>{errorText(repos.error)}</Alert>}
              <div className="relative">
                <RiSearchLine size={18} className="absolute left-3.5 top-3.5 text-faint" aria-hidden />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Поиск по названию"
                  aria-label="Поиск репозитория"
                  className="h-11 w-full rounded-control border border-line bg-white pl-10 pr-3.5 text-[15px] outline-none focus:border-brand focus:ring-4 focus:ring-brand-tint/70"
                />
              </div>
              {repos.isPending && <p className="text-sm text-muted">Загружаем список с GitHub…</p>}
              {repos.data && repos.data.repos.length === 0 && (
                <p className="text-[15px] text-muted">Приложению Atlas пока не открыт ни один репозиторий.</p>
              )}
              <ul className="divide-y divide-line">
                {shown.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 truncate text-[15px] font-semibold">
                        {r.fullName}
                        {r.private && <span className="rounded-full border border-line px-2 py-0.5 text-xs font-semibold text-muted">private</span>}
                      </p>
                      <p className="truncate text-sm text-muted">
                        {r.description || "Без описания"}
                        {r.pushedAt && ` · изменён ${dateTime(r.pushedAt)}`}
                      </p>
                    </div>
                    <Button className="h-9 px-3.5 text-sm" loading={link.isPending && link.variables === r.id} disabled={link.isPending} onClick={() => link.mutate(r.id)}>
                      Импортировать
                    </Button>
                  </li>
                ))}
              </ul>
              {github.data?.installUrl && (
                <p className="text-sm text-muted">
                  Нет нужного репозитория?{" "}
                  <a href={github.data.installUrl} target="_blank" rel="noreferrer" className="font-semibold text-brand hover:underline">
                    Откройте к нему доступ на GitHub
                  </a>
                  , затем обновите страницу.
                </p>
              )}
            </div>
          </Card>
        )}
      </div>
    </>
  );
}

// ── Структура файлов ──

interface TreeNode {
  entry: FileEntryDto;
  name: string;
  children: TreeNode[];
}

/** Flat sorted paths → nested folders, folders first. */
function buildTree(files: FileEntryDto[]): TreeNode[] {
  const root: TreeNode[] = [];
  const dirs = new Map<string, TreeNode>();
  for (const f of files) {
    const slash = f.path.lastIndexOf("/");
    const node: TreeNode = { entry: f, name: f.path.slice(slash + 1), children: [] };
    if (f.kind === "dir") dirs.set(f.path, node);
    (slash > 0 ? (dirs.get(f.path.slice(0, slash))?.children ?? root) : root).push(node);
  }
  const sort = (list: TreeNode[]) => {
    list.sort((a, b) => Number(b.entry.kind === "dir") - Number(a.entry.kind === "dir") || a.name.localeCompare(b.name));
    list.forEach((n) => sort(n.children));
  };
  sort(root);
  return root;
}

function TreeRows({ nodes, depth, open, toggle, fileUrl, codeOf }: { nodes: TreeNode[]; depth: number; open: Set<string>; toggle: (p: string) => void; fileUrl: (p: string) => string; codeOf: (fileId: string) => string }) {
  return (
    <>
      {nodes.map((n) => {
        const isDir = n.entry.kind === "dir";
        const expanded = open.has(n.entry.path);
        return (
          <li key={n.entry.id}>
            <div className="flex min-h-9 items-center gap-1.5 rounded-lg pr-2 hover:bg-brand-wash" style={{ paddingLeft: depth * 16 + 4 }}>
              {isDir ? (
                <button
                  type="button"
                  onClick={() => toggle(n.entry.path)}
                  aria-expanded={expanded}
                  className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 text-left text-[15px] font-semibold"
                >
                  {expanded ? <RiArrowDownSLine size={18} className="shrink-0 text-muted" aria-hidden /> : <RiArrowRightSLine size={18} className="shrink-0 text-muted" aria-hidden />}
                  <RiFolder3Fill size={18} className="shrink-0 text-brand-soft" aria-hidden />
                  <span className="truncate">{n.name}</span>
                  <span className="ml-1 text-xs font-medium text-faint">{n.children.length}</span>
                </button>
              ) : (
                n.entry.kind === "submodule" ? (
                  <a href={fileUrl(n.entry.path)} target="_blank" rel="noreferrer" className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 pl-[22px] text-[15px] hover:text-brand" title="Открыть на GitHub">
                    <RiFileLine size={17} className="shrink-0 text-muted" aria-hidden />
                    <span className="truncate">{n.name}</span>
                    <span className="text-xs text-faint">подмодуль</span>
                  </a>
                ) : (
                  <Link to={codeOf(n.entry.id)} className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 pl-[22px] text-[15px] hover:text-brand" data-testid="file-open">
                    <RiFileLine size={17} className="shrink-0 text-muted" aria-hidden />
                    <span className="truncate">{n.name}</span>
                  </Link>
                )
              )}
              {!isDir && (
                <span className="hidden shrink-0 gap-3 text-[13px] text-muted sm:flex">
                  {n.entry.language && <span>{n.entry.language}</span>}
                  <span className="w-16 text-right">{kb(n.entry.size)}</span>
                </span>
              )}
            </div>
            {isDir && expanded && (
              <ul>
                <TreeRows nodes={n.children} depth={depth + 1} open={open} toggle={toggle} fileUrl={fileUrl} codeOf={codeOf} />
              </ul>
            )}
          </li>
        );
      })}
    </>
  );
}

export function ProjectFilesPage() {
  const id = useProjectId();
  const project = useProject(id);
  const files = useFiles(id, project.data?.source);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const tree = useMemo(() => buildTree(files.data ?? []), [files.data]);
  const q = query.trim().toLowerCase();
  const matches = useMemo(() => (q ? (files.data ?? []).filter((f) => f.kind !== "dir" && f.path.toLowerCase().includes(q)).slice(0, 200) : []), [files.data, q]);
  const toggle = (p: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });

  return (
    <ProjectFrame id={id}>
      {(p) => {
        const s = p.source;
        if (!s) return <Navigate to={`/projects/${p.id}/import`} replace />;
        // Files open in Atlas (read from GitHub when opened); submodules on GitHub.
        const fileUrl = (path: string) => `${s.htmlUrl}/blob/${encodeURIComponent(s.branch)}/${path.split("/").map(encodeURIComponent).join("/")}`;
        return (
          <Card
            title="Структура файлов"
            description={`${s.fullName} · ${s.branch}${s.headSha ? ` · ${s.headSha.slice(0, 7)}` : ""} · файлы открываются в Atlas`}
            action={<SyncButton p={p} />}
          >
            {files.isError && <Alert>{errorText(files.error)}</Alert>}
            {s.status === "failed" && <div className="mb-3"><Alert>{codeText(s.error)} Показана структура из последнего удачного импорта.</Alert></div>}
            {files.data?.length === 0 && <p className="text-[15px] text-muted">{s.status === "ready" ? "Репозиторий пуст." : "Структура появится после импорта."}</p>}
            {!!files.data?.length && (
              <>
                <div className="relative mb-3">
                  <RiSearchLine size={18} className="absolute left-3.5 top-3.5 text-faint" aria-hidden />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Найти файл"
                    aria-label="Найти файл"
                    className="h-11 w-full rounded-control border border-line bg-white pl-10 pr-3.5 text-[15px] outline-none focus:border-brand focus:ring-4 focus:ring-brand-tint/70"
                  />
                </div>
                {q ? (
                  <ul aria-label="Найденные файлы">
                    {matches.length === 0 && <li className="py-2 text-[15px] text-muted">Ничего не найдено.</li>}
                    {matches.map((f) => (
                      <li key={f.id}>
                        <Link to={`/projects/${p.id}/code/${f.id}`} className="flex min-h-9 items-center gap-1.5 rounded-lg px-1 text-[15px] hover:bg-brand-wash hover:text-brand">
                          <RiFileLine size={17} className="shrink-0 text-muted" aria-hidden />
                          <span className="truncate">{f.path}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <ul aria-label="Дерево файлов" className="-mx-1">
                    <TreeRows nodes={tree} depth={0} open={open} toggle={toggle} fileUrl={fileUrl} codeOf={(f) => `/projects/${p.id}/code/${f}`} />
                  </ul>
                )}
              </>
            )}
          </Card>
        );
      }}
    </ProjectFrame>
  );
}

// ── Настройки проекта ──

export function ProjectSettingsPage() {
  const id = useProjectId();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [confirmName, setConfirmName] = useState("");
  const [unlinkAsk, setUnlinkAsk] = useState(false);
  const save = useMutation({
    mutationFn: (v: Record<string, string>) => api<{ project: ProjectDto }>("PATCH", `/projects/${id}`, v),
    onSuccess: ({ project }) => {
      qc.setQueryData(["projects", id], project);
      qc.invalidateQueries({ queryKey: ["projects"], exact: true });
    },
  });
  const unlink = useMutation({
    mutationFn: () => api("DELETE", `/projects/${id}/source`),
    onSuccess: () => {
      setUnlinkAsk(false);
      qc.invalidateQueries({ queryKey: ["projects"] });
    },
  });
  const stepUp = useStepUp();
  const remove = useMutation({
    mutationFn: () => stepUp.run(() => api("DELETE", `/projects/${id}`, { confirmName })),
    onSuccess: () => {
      qc.removeQueries({ queryKey: ["projects", id] });
      qc.invalidateQueries({ queryKey: ["projects"] });
      navigate("/projects", { replace: true });
    },
  });

  return (
    <ProjectFrame id={id}>
      {(p) => (
        <div className="space-y-5">
          {stepUp.dialog}
          <Card title="Основные настройки">
            {save.isSuccess && <div className="mb-4"><Alert tone="success">Сохранено.</Alert></div>}
            <ProjectForm key={p.updatedAt} initial={p} submit={save.mutate} pending={save.isPending} error={save.error} label="Сохранить" />
          </Card>
          {!account&&p.source && (
            <Card title="Источник кода" description={`Подключён ${p.source.fullName} (хранится на GitHub).`}>
              {!unlinkAsk ? (
                <Button variant="secondary" onClick={() => setUnlinkAsk(true)}>
                  Отключить репозиторий
                </Button>
              ) : (
                <div className="space-y-3">
                  <p className="text-[15px]">Импортированная структура будет удалена из AtlasHub. Сам репозиторий на GitHub не изменится.</p>
                  <div className="flex gap-3">
                    <Button variant="danger" loading={unlink.isPending} onClick={() => unlink.mutate()}>
                      Отключить
                    </Button>
                    <Button variant="secondary" onClick={() => setUnlinkAsk(false)}>
                      Отмена
                    </Button>
                  </div>
                  {unlink.isError && <Alert>{errorText(unlink.error)}</Alert>}
                </div>
              )}
            </Card>
          )}
          <Card title="Удаление проекта" description="Проект и всё, что Atlas о нём сохранил, будут удалены без возможности восстановления.">
            <form
              className="max-w-md space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                remove.mutate();
              }}
            >
              {remove.isError && <Alert>{errorText(remove.error)}</Alert>}
              <Field label={`Введите название проекта: ${p.name}`} value={confirmName} onChange={(e) => setConfirmName(e.target.value)} autoComplete="off" />
              <Button variant="danger" type="submit" disabled={confirmName.trim() !== p.name} loading={remove.isPending}>
                Удалить проект
              </Button>
            </form>
          </Card>
        </div>
      )}
    </ProjectFrame>
  );
}
