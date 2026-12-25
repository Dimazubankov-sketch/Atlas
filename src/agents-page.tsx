import type { AgentEventDto, AgentTokenCreatedDto, AgentTokenDto, ProjectDto } from "@atlas/shared";
import { RiCheckLine, RiFileCopyLine, RiKey2Line, RiRobot2Line } from "@remixicon/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, errorText } from "./api";
import { PageTitle } from "./pages";
import { useStepUp } from "./step-up";
import { Alert, Button, Card, Field, cx } from "./ui";

// Stage 6: «Агенты». An agent (Claude, another MCP client) connects with a key its owner made here and reads the
// projects chosen for that key: their architecture, files, documents and code. Read-only; every call is logged.
// Agents are a section of management, never nodes of a project's map (docs/DECISIONS.md, 26).

const WHEN = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const when = (iso: string | null) => (iso ? WHEN.format(new Date(iso)) : "—");

const TOOL: Record<string, string> = {
  list_projects: "список проектов",
  get_architecture: "архитектура",
  get_node: "узел архитектуры",
  get_dependencies: "зависимости",
  list_files: "файлы",
  read_file: "чтение файла",
  get_file_context: "место файла",
  search_docs: "поиск документов",
  list_tasks: "список задач",
  get_task: "задача",
  start_task: "начало работы",
  propose_changes: "изменения",
  submit_report: "отчёт",
};

function Copy({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          /* the text stays selectable */
        }
      }}
      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-control border border-line bg-white px-3 text-sm font-semibold hover:border-brand-soft hover:bg-brand-wash"
    >
      {done ? <RiCheckLine size={16} aria-hidden /> : <RiFileCopyLine size={16} aria-hidden />}
      {done ? "Скопировано" : label}
    </button>
  );
}

/** The key, once: with what an MCP client needs to connect. Kept only in this page's memory. */
function Created({ created, onDone }: { created: AgentTokenCreatedDto; onDone: () => void }) {
  const url = `${window.location.origin}/api/mcp`;
  const cli = `claude mcp add --transport http atlas ${url} --header "Authorization: Bearer ${created.secret}"`;
  const json = JSON.stringify({ mcpServers: { atlas: { type: "http", url, headers: { Authorization: `Bearer ${created.secret}` } } } }, null, 2);
  return (
    <Card title={`Ключ «${created.token.name}» создан`} description="Скопируйте его сейчас: Atlas хранит только отпечаток ключа и больше его не покажет.">
      <div className="flex flex-wrap items-center gap-2" data-testid="agent-secret-box">
        <code className="min-w-0 flex-1 break-all rounded-control bg-brand-wash px-3 py-2.5 font-mono text-sm" data-testid="agent-secret">
          {created.secret}
        </code>
        <Copy text={created.secret} label="Копировать ключ" />
      </div>
      <h3 className="mt-5 text-sm font-bold">Подключение</h3>
      <p className="mt-1 text-sm text-muted">
        Адрес MCP: <code className="break-all font-mono text-ink">{url}</code>. Ключ передаётся в заголовке <code className="font-mono">Authorization: Bearer …</code>.
      </p>
      <p className="mt-3 text-sm font-semibold">Claude Code</p>
      <div className="mt-1 flex flex-wrap items-start gap-2">
        <pre className="min-w-0 flex-1 overflow-x-auto rounded-control border border-line bg-[#fbfaff] p-3 font-mono text-[13px]">{cli}</pre>
        <Copy text={cli} label="Копировать" />
      </div>
      <p className="mt-3 text-sm font-semibold">Другие клиенты MCP (JSON)</p>
      <div className="mt-1 flex flex-wrap items-start gap-2">
        <pre className="min-w-0 flex-1 overflow-x-auto rounded-control border border-line bg-[#fbfaff] p-3 font-mono text-[13px]">{json}</pre>
        <Copy text={json} label="Копировать" />
      </div>
      <div className="mt-5">
        <Button type="button" onClick={onDone} data-testid="agent-secret-done">
          Я сохранил ключ
        </Button>
      </div>
    </Card>
  );
}

function NewToken({ projects, onCreated }: { projects: ProjectDto[]; onCreated: (c: AgentTokenCreatedDto) => void }) {
  const qc = useQueryClient();
  const stepUp = useStepUp();
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [writes, setWrites] = useState<Set<string>>(new Set());
  const create = useMutation({
    mutationFn: () => stepUp.run(() => api<AgentTokenCreatedDto>("POST", "/agents", { name: name.trim(), projects: [...chosen], taskProjects: [...writes].filter((p) => chosen.has(p)) })),
    onSuccess: (c) => {
      qc.invalidateQueries({ queryKey: ["agents"] });
      setName("");
      setChosen(new Set());
      setWrites(new Set());
      onCreated(c);
    },
  });
  return (
    <Card title="Новый ключ агента" description="Агент увидит только выбранные проекты и сможет читать архитектуру, зависимости, файлы, документы и код. Выполнять задачи — только там, где вы это отдельно разрешите.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
        className="space-y-4"
      >
        <Field label="Название" placeholder="Например, Claude Code на ноутбуке" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required data-testid="agent-name" />
        <fieldset>
          <legend className="mb-1.5 text-sm font-semibold">Проекты</legend>
          {projects.length === 0 ? (
            <p className="text-sm text-muted">
              Проектов пока нет. <Link to="/projects/new" className="font-semibold text-brand hover:underline">Создайте проект</Link>.
            </p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {projects.map((p) => (
                <li key={p.id}>
                  <label className={cx("flex min-h-11 cursor-pointer items-center gap-3 rounded-control border px-3 py-2 text-[15px]", chosen.has(p.id) ? "border-brand bg-brand-wash" : "border-line hover:border-brand-soft")}>
                    <input
                      type="checkbox"
                      checked={chosen.has(p.id)}
                      onChange={() =>
                        setChosen((prev) => {
                          const next = new Set(prev);
                          if (next.has(p.id)) next.delete(p.id);
                          else next.add(p.id);
                          return next;
                        })
                      }
                      className="h-4 w-4 accent-[#7524f5]"
                    />
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{p.name}</span>
                      <span className="block truncate text-xs text-muted">{p.source ? p.source.fullName : "Репозиторий не подключён"}</span>
                    </span>
                  </label>
                  {chosen.has(p.id) && (
                    <label className="mt-1 flex cursor-pointer items-start gap-2 rounded-control px-3 py-1.5 text-sm" data-testid="agent-task-right">
                      <input
                        type="checkbox"
                        checked={writes.has(p.id)}
                        onChange={() =>
                          setWrites((prev) => {
                            const next = new Set(prev);
                            if (next.has(p.id)) next.delete(p.id);
                            else next.add(p.id);
                            return next;
                          })
                        }
                        className="mt-0.5 h-4 w-4 accent-[#7524f5]"
                      />
                      <span>
                        <span className="font-semibold">Выполнять задачи</span>
                        <span className="block text-xs text-muted">Только задачи, которые вы дадите этому ключу: своя ветка задачи и изменения в её области. Не основная ветка, не слияние, не выпуск.</span>
                      </span>
                    </label>
                  )}
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        {create.isError && <Alert>{errorText(create.error)}</Alert>}
        <Button type="submit" loading={create.isPending} disabled={!name.trim() || chosen.size === 0} data-testid="agent-create">
          <RiKey2Line size={18} aria-hidden />
          Создать ключ
        </Button>
      </form>
      {stepUp.dialog}
    </Card>
  );
}

function Events({ token }: { token: string }) {
  const q = useQuery({ queryKey: ["agents", token, "events"], queryFn: () => api<{ events: AgentEventDto[] }>("GET", `/agents/${token}/events`).then((r) => r.events) });
  if (q.isPending) return <p className="mt-2 text-sm text-muted">Загрузка журнала…</p>;
  if (q.isError) return <p className="mt-2 text-sm text-danger">{errorText(q.error)}</p>;
  if (!q.data.length) return <p className="mt-2 text-sm text-muted">Агент ещё ничего не запрашивал.</p>;
  return (
    <ul className="mt-2 divide-y divide-line/70 text-sm" data-testid="agent-events">
      {q.data.map((e, i) => (
        <li key={i} className="flex flex-wrap gap-x-3 py-1.5">
          <span className="w-36 shrink-0 text-muted">{when(e.at)}</span>
          <span className="font-medium">{TOOL[e.tool] ?? e.tool}</span>
          {e.project && <span className="text-muted">{e.project.name}</span>}
          {!e.ok && <span className="text-danger">отказ{e.error === "NOT_FOUND" ? ": нет доступа или не найдено" : ""}</span>}
        </li>
      ))}
    </ul>
  );
}

function TokenRow({ t }: { t: AgentTokenDto }) {
  const qc = useQueryClient();
  const [log, setLog] = useState(false);
  const [sure, setSure] = useState(false);
  const revoke = useMutation({
    mutationFn: () => api("DELETE", `/agents/${t.id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["agents"] }),
  });
  const off = !!t.revokedAt;
  return (
    <li className="py-4" data-testid="agent-token">
      <div className="flex flex-wrap items-start gap-3">
        <span className={cx("grid h-11 w-11 shrink-0 place-items-center rounded-full", off ? "bg-brand-wash text-faint" : "bg-linear-to-br from-brand-soft to-brand text-white")}>
          <RiRobot2Line size={22} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-bold">
            {t.name} <span className="font-mono text-sm font-normal text-muted">…{t.hint}</span>
            {off && <span className="ml-2 rounded-full bg-danger-wash px-2 py-[2px] text-xs font-semibold text-danger">отозван</span>}
          </p>
          <p className="text-sm text-muted">
            {t.projects.length ? t.projects.map((p) => (p.tasks ? `${p.name} (задачи)` : p.name)).join(", ") : "Проекты удалены"} · создан {when(t.createdAt)} · {t.lastUsedAt ? `последний запрос ${when(t.lastUsedAt)}` : "ещё не использовался"}
            {off && ` · отозван ${when(t.revokedAt)}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" className="h-9 px-3 text-sm" onClick={() => setLog((v) => !v)} aria-expanded={log}>
            Журнал
          </Button>
          {!off &&
            (sure ? (
              <>
                <Button type="button" variant="danger" className="h-9 px-3 text-sm" loading={revoke.isPending} onClick={() => revoke.mutate()} data-testid="agent-revoke-confirm">
                  Отозвать сейчас
                </Button>
                <Button type="button" variant="secondary" className="h-9 px-3 text-sm" onClick={() => setSure(false)}>
                  Отмена
                </Button>
              </>
            ) : (
              <Button type="button" variant="danger" className="h-9 px-3 text-sm" onClick={() => setSure(true)} data-testid="agent-revoke">
                Отозвать
              </Button>
            ))}
        </div>
      </div>
      {revoke.isError && <div className="mt-2"><Alert>{errorText(revoke.error)}</Alert></div>}
      {log && <div className="pl-14"><Events token={t.id} /></div>}
    </li>
  );
}

export function AgentsPage() {
  const tokens = useQuery({ queryKey: ["agents"], queryFn: () => api<{ tokens: AgentTokenDto[] }>("GET", "/agents").then((r) => r.tokens) });
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api<{ projects: ProjectDto[] }>("GET", "/projects").then((r) => r.projects) });
  const [created, setCreated] = useState<AgentTokenCreatedDto | null>(null);
  return (
    <>
      <PageTitle title="Агенты" subtitle="ИИ-агенты подключаются к Atlas по MCP и получают структурированный контекст проекта: архитектуру, зависимости, файлы, документы и код. Только чтение и только разрешённые проекты." />
      <div className="space-y-6">
        {import.meta.env.VITE_LOCAL ? <Card title="Подключение по MCP">Создание ключей доступно в серверной версии Atlas.</Card> : created ? <Created created={created} onDone={() => setCreated(null)} /> : <NewToken projects={projects.data ?? []} onCreated={setCreated} />}
        <Card title="Ключи" description="Агент работает от вашего имени и видит только проекты своего ключа. Каждый запрос попадает в журнал: инструмент, проект и результат, без содержимого.">
          {tokens.isError && <Alert>{errorText(tokens.error)}</Alert>}
          {tokens.data?.length === 0 && <p className="text-[15px] text-muted">Ключей пока нет.</p>}
          <ul className="divide-y divide-line" data-testid="agent-tokens">
            {tokens.data?.map((t) => <TokenRow key={t.id} t={t} />)}
          </ul>
        </Card>
        <p className="text-sm text-muted">Агенты не появляются на карте проекта: карта показывает, из чего состоит проект, а не кто над ним работает.</p>
      </div>
    </>
  );
}
