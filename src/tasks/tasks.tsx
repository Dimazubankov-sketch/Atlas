import {
  TASK_FLOW,
  type FileEntryDto,
  type MapDto,
  type MapNodeKind,
  type ProjectDto,
  type TaskDetailDto,
  type TaskDto,
  type TaskEventDto,
  type TaskPriority,
  type TaskStatus,
} from "@atlas/shared";
import { RiAddLine, RiArrowLeftSLine, RiCloseLine, RiEditLine, RiSearchLine, RiTaskLine } from "@remixicon/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, errorText } from "../api";
import { codeHref } from "../code/code-page";
import { archHref, docHref } from "../code/docs";
import { Markdown } from "../code/markdown";
import { NodeBall } from "../map/map-panel";
import { PageTitle } from "../pages";
import { Alert, Button, Card, Field, cx } from "../ui";
import { TaskWork } from "./work";

// Stage 7: «Задачи». A task belongs to a project and points at parts of its map (architecture nodes, files,
// folders). It is done by the owner or given to an agent key that may work on tasks in that project. People and
// agents are never drawn on the map: the task refers to nodes, nothing more (docs/DECISIONS.md, 26).

export const STATUS: Record<TaskStatus, { title: string; tone: string }> = {
  created: { title: "Создана", tone: "bg-brand-wash text-ink" },
  in_progress: { title: "Выполняется", tone: "bg-sky-50 text-sky-800" },
  review: { title: "Ожидает проверки", tone: "bg-amber-50 text-amber-800" },
  rework: { title: "На доработке", tone: "bg-rose-50 text-rose-800" },
  done: { title: "Завершена", tone: "bg-emerald-50 text-emerald-800" },
};
export const PRIORITY: Record<TaskPriority, { title: string; tone: string }> = {
  low: { title: "Низкий", tone: "text-faint" },
  normal: { title: "Обычный", tone: "text-muted" },
  high: { title: "Высокий", tone: "text-amber-700" },
  urgent: { title: "Срочный", tone: "text-danger" },
};
const WHEN = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const when = (iso: string) => WHEN.format(new Date(iso));

export const StatusPill = ({ s }: { s: TaskStatus }) => <span className={cx("inline-block whitespace-nowrap rounded-full px-2.5 py-[3px] text-xs font-semibold", STATUS[s].tone)} data-testid="task-status">{STATUS[s].title}</span>;

/** The architecture of a project, for choosing nodes: [id, kind, name, path]. */
function useArchNodes(projectId: string | null) {
  return useQuery({
    queryKey: ["projects", projectId, "map", "architecture", "nodes"],
    enabled: !!projectId,
    staleTime: 60_000,
    queryFn: () =>
      api<{ map: MapDto }>("GET", `/projects/${projectId}/map?layer=architecture`).then((r) =>
        r.map.nodes.filter((n) => n[0].startsWith("atlas:arch/")).map((n) => ({ id: n[0], kind: n[2], name: n[3], path: n[4]?.path ?? null })),
      ),
  });
}
function useTree(projectId: string | null) {
  return useQuery({ queryKey: ["projects", projectId, "files", "all"], enabled: !!projectId, staleTime: 60_000, queryFn: () => api<{ files: FileEntryDto[] }>("GET", `/projects/${projectId}/files`).then((r) => r.files) });
}

// ── the list ──

export function TasksPage() {
  const [params, setParams] = useSearchParams();
  const project = params.get("project") ?? "";
  const status = (params.get("status") ?? "") as TaskStatus | "";
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api<{ projects: ProjectDto[] }>("GET", "/projects").then((r) => r.projects) });
  const q = useQuery({
    queryKey: ["tasks", project, status],
    queryFn: () => api<{ tasks: TaskDto[] }>("GET", `/tasks?${new URLSearchParams({ ...(project ? { project } : {}), ...(status ? { status } : {}) })}`).then((r) => r.tasks),
  });
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <PageTitle title="Задачи" subtitle="Задачи проектов: что сделать, в какой части проекта, кто выполняет и что получилось. Изменения кода проходят через вашу проверку." />
        <Link to={`/tasks/new${project ? `?project=${project}` : ""}`} className="mb-6 inline-flex h-11 items-center gap-2 rounded-control bg-brand px-5 text-[15px] font-semibold text-white shadow-[0_6px_16px_rgb(117_36_245/0.28)] hover:bg-brand-strong" data-testid="task-new">
          <RiAddLine size={18} aria-hidden />
          Новая задача
        </Link>
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <select value={project} onChange={(e) => set("project", e.target.value)} aria-label="Проект" className="h-10 max-w-full rounded-control border border-line bg-white px-3 text-sm font-semibold">
          <option value="">Все проекты</option>
          {projects.data?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <div className="-mx-1 flex max-w-full gap-1.5 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Состояние">
          {(["", "created", "in_progress", "review", "rework", "done"] as const).map((s) => (
            <button key={s} type="button" role="tab" aria-selected={status === s} onClick={() => set("status", s)} className={cx("h-9 shrink-0 whitespace-nowrap rounded-full border px-3 text-sm font-semibold", status === s ? "border-brand bg-brand text-white" : "border-line bg-white text-muted hover:text-ink")}>
              {s ? STATUS[s].title : "Все"}
            </button>
          ))}
        </div>
      </div>
      {q.isError && <Alert>{errorText(q.error)}</Alert>}
      {q.data?.length === 0 && (
        <Card>
          <p className="text-[15px] text-muted">{project || status ? "Таких задач нет." : "Задач пока нет. Создайте первую — здесь или из узла на карте архитектуры."}</p>
        </Card>
      )}
      <ul className="space-y-3" data-testid="task-list">
        {q.data?.map((t) => (
          <li key={t.id}>
            <Link to={`/tasks/${t.id}`} className="block rounded-card border border-line bg-white p-4 shadow-card hover:border-brand-soft sm:p-5" data-testid="task-item">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill s={t.status} />
                <span className={cx("text-xs font-semibold", PRIORITY[t.priority].tone)}>{PRIORITY[t.priority].title}</span>
                <span className="text-xs text-muted">
                  {t.project.name} · #{t.number}
                </span>
              </div>
              <p className="mt-1.5 text-[17px] font-bold">{t.title}</p>
              <p className="mt-0.5 truncate text-sm text-muted">
                {[t.nodes.map((n) => n.name).join(", "), t.paths.length ? `${t.paths.length} путей` : "", t.assignee ? `агент: ${t.assignee.name}` : "выполняете вы"].filter(Boolean).join(" · ")}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

// ── the form ──

interface Draft {
  project: string;
  title: string;
  description: string;
  priority: TaskPriority;
  nodes: string[];
  paths: string[];
  allowDelete: boolean;
  assignee: string | null;
}

function Picker<T extends { key: string }>({ label, placeholder, items, chosen, render, onAdd, testid }: { label: string; placeholder: string; items: (T & { text: string })[]; chosen: Set<string>; render: (t: T) => ReactNode; onAdd: (key: string) => void; testid: string }) {
  const [q, setQ] = useState("");
  const found = useMemo(() => {
    const w = q.trim().toLowerCase();
    return w ? items.filter((i) => !chosen.has(i.key) && i.text.toLowerCase().includes(w)).slice(0, 8) : [];
  }, [q, items, chosen]);
  return (
    <div>
      <div className="relative">
        <RiSearchLine size={18} className="absolute left-3.5 top-3 text-faint" aria-hidden />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label={label} className="h-11 w-full rounded-control border border-line bg-white pl-10 pr-3 text-[15px] outline-none focus:border-brand focus:ring-4 focus:ring-brand-tint/70" data-testid={testid} />
      </div>
      {found.length > 0 && (
        <ul className="mt-1 max-h-64 overflow-y-auto rounded-control border border-line bg-white shadow-card">
          {found.map((i) => (
            <li key={i.key}>
              <button
                type="button"
                onClick={() => {
                  onAdd(i.key);
                  setQ("");
                }}
                className="flex min-h-10 w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-brand-wash"
              >
                {render(i)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const Chip = ({ children, onRemove }: { children: ReactNode; onRemove: () => void }) => (
  <li className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-line bg-white py-1 pl-2.5 pr-1 text-sm">
    <span className="min-w-0 truncate">{children}</span>
    <button type="button" onClick={onRemove} aria-label="Убрать" className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-muted hover:bg-brand-wash hover:text-ink">
      <RiCloseLine size={15} />
    </button>
  </li>
);

function TaskForm({ initial, fixedProject, submitLabel, onSubmit, busy, error, onCancel }: { initial: Draft; fixedProject: boolean; submitLabel: string; onSubmit: (d: Draft) => void; busy: boolean; error: unknown; onCancel?: () => void }) {
  const [d, setD] = useState<Draft>(initial);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api<{ projects: ProjectDto[] }>("GET", "/projects").then((r) => r.projects) });
  const arch = useArchNodes(d.project || null);
  const tree = useTree(d.project || null);
  const agents = useQuery({ queryKey: ["tasks", "assignable", d.project], enabled: !!d.project, queryFn: () => api<{ agents: { id: string; name: string }[] }>("GET", `/tasks/assignable?project=${d.project}`).then((r) => r.agents) });
  const nodeItems = useMemo(() => (arch.data ?? []).map((n) => ({ key: n.id, text: `${n.name} ${n.path ?? ""}`, ...n })), [arch.data]);
  const pathItems = useMemo(() => (tree.data ?? []).filter((f) => f.kind !== "submodule").map((f) => ({ key: f.path, text: f.path, kind: f.kind })), [tree.data]);
  const byNode = new Map(nodeItems.map((n) => [n.key, n]));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(d);
      }}
      className="space-y-5"
      data-testid="task-form"
    >
      {!fixedProject && (
        <div>
          <label className="mb-1.5 block text-sm font-semibold" htmlFor="task-project">
            Проект
          </label>
          <select id="task-project" required value={d.project} onChange={(e) => setD({ ...d, project: e.target.value, nodes: [], paths: [], assignee: null })} className="h-11 w-full rounded-control border border-line bg-white px-3 text-[15px]">
            <option value="">Выберите проект</option>
            {projects.data?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <Field label="Что сделать" value={d.title} onChange={(e) => set("title", e.target.value)} maxLength={200} required data-testid="task-title" />
      <div>
        <label className="mb-1.5 block text-sm font-semibold" htmlFor="task-desc">
          Подробности
        </label>
        <textarea id="task-desc" value={d.description} onChange={(e) => set("description", e.target.value)} rows={6} maxLength={20000} placeholder="Что должно получиться, ограничения, как проверить. Можно Markdown." className="w-full rounded-control border border-line bg-white px-3.5 py-2.5 text-[15px] outline-none focus:border-brand focus:ring-4 focus:ring-brand-tint/70" data-testid="task-description" />
      </div>
      <fieldset>
        <legend className="mb-1.5 text-sm font-semibold">Приоритет</legend>
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(PRIORITY) as TaskPriority[]).map((p) => (
            <button key={p} type="button" aria-pressed={d.priority === p} onClick={() => set("priority", p)} className={cx("h-9 rounded-full border px-3 text-sm font-semibold", d.priority === p ? "border-brand bg-brand text-white" : "border-line bg-white text-muted hover:text-ink")}>
              {PRIORITY[p].title}
            </button>
          ))}
        </div>
      </fieldset>
      {d.project && (
        <>
          <fieldset>
            <legend className="mb-1 text-sm font-semibold">Части архитектуры</legend>
            <p className="mb-1.5 text-xs text-muted">Модули, сервисы, API, базы, к которым относится задача. Их папки входят в область изменений.</p>
            {d.nodes.length > 0 && (
              <ul className="mb-2 flex flex-wrap gap-1.5" data-testid="task-nodes">
                {d.nodes.map((id) => (
                  <Chip key={id} onRemove={() => set("nodes", d.nodes.filter((x) => x !== id))}>
                    <span className="inline-flex items-center gap-1.5">
                      <NodeBall kind={(byNode.get(id)?.kind ?? "module") as MapNodeKind} size={16} />
                      {byNode.get(id)?.name ?? "…"}
                    </span>
                  </Chip>
                ))}
              </ul>
            )}
            {arch.data && !arch.data.length ? (
              <p className="text-sm text-muted">Архитектура проекта ещё не построена.</p>
            ) : (
              <Picker label="Найти узел" placeholder="Найти модуль, сервис, API…" items={nodeItems} chosen={new Set(d.nodes)} onAdd={(k) => set("nodes", [...d.nodes, k])} testid="task-node-search" render={(n) => (<><NodeBall kind={n.kind as MapNodeKind} size={18} /><span className="font-medium">{n.name}</span><span className="truncate text-xs text-muted">{n.path}</span></>)} />
            )}
          </fieldset>
          <fieldset>
            <legend className="mb-1 text-sm font-semibold">Файлы и папки</legend>
            <p className="mb-1.5 text-xs text-muted">Вместе с папками узлов — область, в которой агенту разрешено менять код.</p>
            {d.paths.length > 0 && (
              <ul className="mb-2 flex flex-wrap gap-1.5" data-testid="task-paths">
                {d.paths.map((p) => (
                  <Chip key={p} onRemove={() => set("paths", d.paths.filter((x) => x !== p))}>
                    <span className="font-mono text-[13px]">{p}</span>
                  </Chip>
                ))}
              </ul>
            )}
            <Picker label="Найти файл или папку" placeholder="Найти файл или папку…" items={pathItems} chosen={new Set(d.paths)} onAdd={(k) => set("paths", [...d.paths, k])} testid="task-path-search" render={(f) => (<><span className="w-12 shrink-0 text-xs text-muted">{f.kind === "dir" ? "папка" : "файл"}</span><span className="truncate font-mono text-[13px]">{f.key}</span></>)} />
          </fieldset>
          <label className="flex cursor-pointer items-start gap-2.5 text-[15px]">
            <input type="checkbox" checked={d.allowDelete} onChange={(e) => set("allowDelete", e.target.checked)} className="mt-1 h-4 w-4 accent-[#7524f5]" data-testid="task-allow-delete" />
            <span>
              Разрешить удалять файлы
              <span className="block text-xs text-muted">Только внутри области задачи. Без этого изменения, удаляющие файлы, не принимаются.</span>
            </span>
          </label>
          <div>
            <label className="mb-1.5 block text-sm font-semibold" htmlFor="task-assignee">
              Исполнитель
            </label>
            <select id="task-assignee" value={d.assignee ?? ""} onChange={(e) => set("assignee", e.target.value || null)} className="h-11 w-full rounded-control border border-line bg-white px-3 text-[15px]" data-testid="task-assignee">
              <option value="">Вы сами</option>
              {agents.data?.map((a) => (
                <option key={a.id} value={a.id}>
                  Агент: {a.name}
                </option>
              ))}
            </select>
            {agents.data && !agents.data.length && (
              <p className="mt-1 text-xs text-muted">
                Чтобы дать задачу агенту, создайте в разделе <Link to="/agents" className="font-semibold text-brand hover:underline">«Агенты»</Link> ключ с правом «Выполнять задачи» в этом проекте.
              </p>
            )}
          </div>
        </>
      )}
      {error ? <Alert>{errorText(error)}</Alert> : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" loading={busy} disabled={!d.project || !d.title.trim()} data-testid="task-save">
          {submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel}>
            Отмена
          </Button>
        )}
      </div>
    </form>
  );
}

export function TaskNewPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const create = useMutation({
    mutationFn: (d: Draft) => api<{ task: TaskDto }>("POST", "/tasks", { ...d, title: d.title.trim() }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["tasks"] });
      navigate(`/tasks/${r.task.id}`, { replace: true });
    },
  });
  const node = params.get("node"), file = params.get("file");
  // A file or folder from the map comes by its id (paths never go into addresses).
  const tree = useTree(file ? params.get("project") : null);
  const path = file ? (tree.data?.find((f) => f.id === file)?.path ?? null) : null;
  if (file && tree.isPending) return <p className="text-muted">Загрузка…</p>;
  return (
    <>
      <Link to="/tasks" className="inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-brand">
        <RiArrowLeftSLine size={18} aria-hidden />
        Задачи
      </Link>
      <div className="mt-2">
        <PageTitle title="Новая задача" />
      </div>
      <Card>
        <TaskForm
          initial={{ project: params.get("project") ?? "", title: "", description: "", priority: "normal", nodes: node ? [node] : [], paths: path ? [path] : [], allowDelete: false, assignee: null }}
          fixedProject={false}
          submitLabel="Создать задачу"
          onSubmit={(d) => create.mutate(d)}
          busy={create.isPending}
          error={create.error}
        />
      </Card>
    </>
  );
}

// ── one task ──

const files = (n: number) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? "файл" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "файла" : "файлов"}`;

const EVENT: Record<string, (e: TaskEventDto) => string> = {
  created: () => "Задача создана",
  edited: (e) => `Изменены: ${((e.data.fields as string[]) ?? []).map((f) => ({ title: "название", description: "подробности", priority: "приоритет", allowDelete: "удаление файлов", scope: "область" })[f] ?? f).join(", ")}`,
  assigned: (e) => (e.data.agent ? `Передана агенту «${e.data.agent}»` : "Исполнитель — владелец"),
  status: (e) => `${STATUS[e.data.from as TaskStatus]?.title ?? ""} → ${STATUS[e.data.to as TaskStatus]?.title ?? ""}`,
  branch: (e) => `Создана ветка ${e.data.branch} от ${String(e.data.base ?? "").slice(0, 7)}`,
  commit: (e) => `Изменения: ${files(Number(e.data.files))}, коммит ${String(e.data.commit ?? "").slice(0, 7)}${e.data.message ? ` — ${e.data.message}` : ""}`,
  refused: (e) => `Изменения не приняты: ${e.data.reason}`,
  report: () => "Отчёт агента",
  pull_request: (e) => `Открыт Pull Request #${e.data.number}`,
};

function History({ events }: { events: TaskEventDto[] }) {
  return (
    <ol className="relative space-y-3 border-l-2 border-line pl-4" data-testid="task-history">
      {[...events].reverse().map((e, i) => (
        <li key={i} className="text-sm">
          <span className="absolute -left-[5px] mt-1.5 h-2 w-2 rounded-full bg-brand-soft" aria-hidden />
          <p className="font-medium">{(EVENT[e.type] ?? (() => e.type))(e)}</p>
          {typeof e.data.comment === "string" && <p className="mt-0.5 whitespace-pre-wrap rounded-control bg-brand-wash px-3 py-2 text-ink">{e.data.comment}</p>}
          <p className="text-xs text-muted">
            {e.actor === "agent" ? `агент «${e.agent ?? "отозванный ключ"}»` : e.actor === "atlas" ? "Atlas" : "вы"} · {when(e.at)}
          </p>
        </li>
      ))}
    </ol>
  );
}

function Section({ title, children, count, testid }: { title: string; children: ReactNode; count?: number; testid?: string }) {
  return (
    <section className="mt-6 first:mt-0" data-testid={testid}>
      <h2 className="mb-2 text-[15px] font-bold">
        {title} {count !== undefined && <span className="font-normal text-muted">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

/** What the owner can do with a task at its state. Agents move it themselves over MCP. */
function Actions({ d, onDone }: { d: TaskDetailDto; onDone: (r: TaskDetailDto) => void }) {
  const t = d.task;
  const [rework, setRework] = useState(false);
  const [comment, setComment] = useState("");
  const move = useMutation({ mutationFn: (b: { to: TaskStatus; comment?: string }) => api<TaskDetailDto>("POST", `/tasks/${t.id}/status`, b), onSuccess: (r) => { setRework(false); setComment(""); onDone(r); } });
  const next = TASK_FLOW[t.status];
  const label: Partial<Record<TaskStatus, string>> = { in_progress: t.status === "rework" ? "Снова в работу" : "Начать", review: "На проверку", done: "Принять и завершить", rework: "Вернуть на доработку" };
  if (!next.length) return null;
  return (
    <div data-testid="task-actions">
      <div className="flex flex-wrap gap-2">
        {next.map((to) =>
          to === "rework" ? (
            <Button key={to} type="button" variant="secondary" onClick={() => setRework((v) => !v)} aria-expanded={rework} data-testid="task-to-rework">
              {label[to]}
            </Button>
          ) : (
            <Button key={to} type="button" variant={to === "done" || to === "in_progress" ? "primary" : "secondary"} loading={move.isPending && move.variables?.to === to} onClick={() => move.mutate({ to })} data-testid={`task-to-${to}`}>
              {label[to]}
            </Button>
          ),
        )}
      </div>
      {rework && (
        <form
          className="mt-3 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            move.mutate({ to: "rework", comment: comment.trim() });
          }}
        >
          <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} required maxLength={5000} placeholder="Что исправить" aria-label="Что исправить" className="w-full rounded-control border border-line bg-white px-3.5 py-2.5 text-[15px] outline-none focus:border-brand focus:ring-4 focus:ring-brand-tint/70" data-testid="task-rework-comment" />
          <Button type="submit" loading={move.isPending} disabled={!comment.trim()} data-testid="task-rework-send">
            Вернуть с комментарием
          </Button>
        </form>
      )}
      {move.isError && <div className="mt-2"><Alert>{errorText(move.error)}</Alert></div>}
    </div>
  );
}

export function TaskPage() {
  const { task = "" } = useParams();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const q = useQuery({ queryKey: ["tasks", "one", task], queryFn: () => api<TaskDetailDto>("GET", `/tasks/${task}`) });
  const save = useMutation({
    mutationFn: (d: Draft) => api<{ task: TaskDto }>("PATCH", `/tasks/${task}`, { title: d.title.trim(), description: d.description, priority: d.priority, nodes: d.nodes, paths: d.paths, allowDelete: d.allowDelete, assignee: d.assignee }),
    onSuccess: () => {
      setEditing(false);
      qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
  if (q.isPending) return <p className="text-muted">Загрузка задачи…</p>;
  if (q.isError) return <Alert>{errorText(q.error)}</Alert>;
  const { task: t, context, events } = q.data;
  const update = (r: TaskDetailDto) => {
    qc.setQueryData(["tasks", "one", task], r);
    qc.invalidateQueries({ queryKey: ["tasks"], exact: false, predicate: (x) => x.queryKey[1] !== "one" });
  };
  return (
    <>
      <Link to="/tasks" className="inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-brand">
        <RiArrowLeftSLine size={18} aria-hidden />
        Задачи
      </Link>
      <div className="mb-5 mt-2">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill s={t.status} />
          <span className={cx("text-sm font-semibold", PRIORITY[t.priority].tone)}>{PRIORITY[t.priority].title} приоритет</span>
          <Link to={`/projects/${t.project.id}`} className="text-sm text-muted hover:text-brand">
            {t.project.name} · #{t.number}
          </Link>
        </div>
        <h1 className="mt-1.5 break-words text-2xl font-bold md:text-[28px]" data-testid="task-title-view">
          {t.title}
        </h1>
        <p className="mt-1 text-sm text-muted">
          {t.assignee ? `Исполнитель: агент «${t.assignee.name}»${t.assignee.revoked ? " (ключ отозван)" : ""}` : "Исполнитель: вы"} · обновлена {when(t.updatedAt)}
        </p>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          <Card>
            {editing ? (
              <TaskForm
                initial={{ project: t.project.id, title: t.title, description: t.description, priority: t.priority, nodes: t.nodes.map((n) => n.id), paths: t.paths, allowDelete: t.allowDelete, assignee: t.assignee && !t.assignee.revoked ? t.assignee.id : null }}
                fixedProject
                submitLabel="Сохранить"
                onSubmit={(d) => save.mutate(d)}
                busy={save.isPending}
                error={save.error}
                onCancel={() => setEditing(false)}
              />
            ) : (
              <>
                {t.status !== "done" && (<div className="mb-2 flex flex-wrap items-start justify-between gap-3">
                  <Actions d={q.data} onDone={update} />
                  {(
                    <Button type="button" variant="secondary" className="h-10 px-4 text-sm" onClick={() => setEditing(true)} data-testid="task-edit">
                      <RiEditLine size={16} aria-hidden />
                      Изменить
                    </Button>
                  )}
                </div>)}
                <Section title="Описание">
                  {t.description.trim() ? <Markdown text={t.description} /> : <p className="text-sm text-muted">Без подробностей.</p>}
                </Section>
                <TaskWork d={q.data} onChange={update} />
                <Section title="Область задачи" testid="task-scope">
                  {t.nodes.length === 0 && t.paths.length === 0 && <p className="text-sm text-muted">Не указана: агент не сможет менять код, пока вы не выберете узлы, файлы или папки.</p>}
                  <ul className="space-y-1">
                    {context.nodes.map((n) => (
                      <li key={n.id} className="text-sm">
                        <Link to={archHref(t.project.id, n.id)} className="inline-flex items-center gap-1.5 font-semibold text-brand hover:underline">
                          <NodeBall kind={n.kind as MapNodeKind} size={18} />
                          {n.name}
                        </Link>
                        {n.path && <span className="ml-1.5 font-mono text-xs text-muted">{n.path}</span>}
                        {(n.uses.length > 0 || n.usedBy.length > 0) && (
                          <p className="pl-6 text-xs text-muted">
                            {n.uses.length > 0 && `использует: ${n.uses.map((u) => u.name).join(", ")}`}
                            {n.uses.length > 0 && n.usedBy.length > 0 && " · "}
                            {n.usedBy.length > 0 && `используется: ${n.usedBy.map((u) => u.name).join(", ")}`}
                          </p>
                        )}
                      </li>
                    ))}
                    {t.paths.map((p) => (
                      <li key={p} className="font-mono text-[13px]">
                        {p}
                      </li>
                    ))}
                  </ul>
                  {t.allowDelete && <p className="mt-2 text-xs font-semibold text-amber-800">Удаление файлов в области разрешено.</p>}
                </Section>
              </>
            )}
          </Card>
        </div>
        <aside className="min-w-0 space-y-6">
          <Card title="Контекст" description="Что Atlas нашёл вокруг задачи: файлы области и документы.">
            <p className="text-sm font-semibold" data-testid="task-files-total">
              Файлов в области: {context.filesTotal.toLocaleString("ru-RU")}
            </p>
            <ul className="mt-1 max-h-60 space-y-0.5 overflow-y-auto">
              {context.files.slice(0, 50).map((f) => (
                <li key={f.id} className="truncate text-xs">
                  <Link to={codeHref(t.project.id, f.id)} className="font-mono text-brand hover:underline">
                    {f.path}
                  </Link>
                </li>
              ))}
            </ul>
            {context.docs.length > 0 && (
              <>
                <p className="mt-3 text-sm font-semibold">Документы</p>
                <ul className="mt-1 space-y-1" data-testid="task-docs">
                  {context.docs.slice(0, 12).map((d) => (
                    <li key={d.path} className="text-sm">
                      {d.fileNode ? (
                        <Link to={docHref(t.project.id, d.fileNode)} className="text-brand hover:underline">
                          {d.title}
                        </Link>
                      ) : (
                        d.title
                      )}
                      <span className="block truncate text-xs text-muted">{d.path}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>
          <Card title="История">
            <History events={events} />
          </Card>
        </aside>
      </div>
    </>
  );
}

export const TasksIcon = RiTaskLine;
