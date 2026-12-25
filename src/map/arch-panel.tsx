import type { ArchEvidence, ArchNodeDetailDto, ArchNodeKind, ArchOrigin, ArchStatusDto } from "@atlas/shared";
import { RiNodeTree, RiTaskLine } from "@remixicon/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, errorText } from "../api";
import { cx } from "../ui";
import { codeHref, useFileIds } from "../code/code-page";
import { NodeBall } from "./map-panel";
import { EDGES, KINDS } from "./style";

// The architecture layer (stage 4) in the node panel: what the analysis knows about a node, and for every
// relation the places in the code that show it. Nothing here is typed in by a person.

const ORIGIN: Record<ArchOrigin, string> = {
  manifest: "манифест пакета",
  structure: "структура папок",
  imports: "импорты в коде",
  routes: "маршруты и вызовы API",
  schema: "схема базы",
  compose: "docker-compose",
};
const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");

/** A place in the code: opens in Atlas's code view at its line; GitHub when the file is not in the imported tree. */
function Place({ path, line, repo, projectId, ids, children }: { path: string; line?: number; repo: ArchNodeDetailDto["repo"]; projectId: string; ids: Map<string, string>; children: React.ReactNode }) {
  const id = ids.get(path);
  const cls = "break-all font-medium text-brand hover:underline";
  if (id) return <Link to={codeHref(projectId, id, line)} className={cls}>{children}</Link>;
  // The commit the analysis read, so a line number points at the same text.
  const ref = repo.commit ?? repo.branch;
  return (
    <a href={`${repo.htmlUrl}/blob/${encodeURIComponent(ref)}/${enc(path)}${line ? `#L${line}` : ""}`} target="_blank" rel="noreferrer" className={cls}>
      {children}
    </a>
  );
}

function Evidence({ items, repo, projectId, ids }: { items: ArchEvidence[]; repo: ArchNodeDetailDto["repo"]; projectId: string; ids: Map<string, string> }) {
  return (
    <ul className="mt-1 space-y-1 border-l-2 border-line pl-3" data-testid="arch-evidence">
      {items.map((e, n) => (
        <li key={n} className="text-xs">
          <Place path={e.path} line={e.line} repo={repo} projectId={projectId} ids={ids}>
            {e.path}
            {e.line ? `:${e.line}` : ""}
          </Place>
          {e.note && <span className="block break-all text-muted">{e.note}</span>}
        </li>
      ))}
    </ul>
  );
}

const Tag = ({ children, tone = "plain" }: { children: React.ReactNode; tone?: "plain" | "guess" }) => (
  <span className={cx("inline-block rounded-full px-2 py-[2px] text-xs font-medium", tone === "guess" ? "bg-amber-50 text-amber-800" : "bg-brand-wash text-ink")}>{children}</span>
);

export function ArchDetail({ projectId, nodeId, onGo }: { projectId: string; nodeId: string; onGo: (nodeId: string) => void }) {
  const uuid = nodeId.slice(nodeId.indexOf("/") + 1);
  const q = useQuery({ queryKey: ["projects", projectId, "arch-node", uuid], queryFn: () => api<ArchNodeDetailDto>("GET", `/projects/${projectId}/architecture/nodes/${uuid}`), staleTime: 60_000 });
  const [open, setOpen] = useState<number | null>(null);
  const [allRoutes, setAllRoutes] = useState(false);
  const ids = useFileIds(projectId);
  if (q.isPending) return <p className="mt-4 text-sm text-muted">Загрузка сведений…</p>;
  if (q.isError) return <p className="mt-4 text-sm text-danger">{errorText(q.error)}</p>;
  const { node, repo, fileNode, relations, docs = [] } = q.data;
  // The sum between components repeats what their parts already say: shown only where there are no parts.
  const direct = relations.filter((r) => !r.rollup);
  const shown = direct.length ? direct : relations;
  const out = shown.filter((r) => r.direction === "out"), into = shown.filter((r) => r.direction === "in");
  const routes = node.routes ?? [];

  const list = (title: string, items: typeof shown, offset: number) =>
    items.length > 0 && (
      <section className="mt-4">
        <h3 className="mb-1.5 text-sm font-bold">
          {title} <span className="font-normal text-muted">{items.length}</span>
        </h3>
        <ul data-testid="arch-relations">
          {items.map((r, n) => {
            const key = offset + n;
            return (
              <li key={key} className="border-b border-line/70 py-1.5 last:border-0">
                <div className="flex items-center gap-2.5">
                  <button type="button" onClick={() => onGo(`atlas:arch/${r.other.id}`)} className="flex min-h-9 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-1 text-left text-sm hover:bg-brand-wash">
                    <NodeBall kind={r.other.kind as ArchNodeKind} size={24} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{r.other.name}</span>
                      <span className="block truncate text-xs text-muted">
                        {r.direction === "out" ? EDGES[r.kind].title : `← ${EDGES[r.kind].title}`} · {r.other.kind === "api" ? "группа API" : KINDS[r.other.kind].title.toLowerCase()}
                      </span>
                    </span>
                  </button>
                  {r.confidence === "inferred" && <Tag tone="guess">предположение</Tag>}
                  <button type="button" onClick={() => setOpen(open === key ? null : key)} aria-expanded={open === key} className="shrink-0 rounded-full border border-line px-2.5 py-1 text-xs font-semibold text-muted hover:border-brand-soft hover:text-ink" title="Места в коде, которые показывают связь" data-testid="arch-evidence-toggle">
                    ×{r.weight}
                  </button>
                </div>
                {open === key && (
                  <div className="pb-1 pl-9">
                    <p className="text-xs text-muted">
                      Основание: {ORIGIN[r.origin]}
                      {r.weight > r.evidence.length ? `. Показаны ${r.evidence.length} из ${r.weight} мест.` : "."}
                    </p>
                    <Evidence items={r.evidence} repo={repo} projectId={projectId} ids={ids} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    );

  return (
    <div data-testid="arch-detail">
      <section className="mt-4">
        <h3 className="mb-1 text-sm font-bold">Откуда это известно</h3>
        <p className="text-sm text-muted">
          {node.confidence === "confirmed" ? "Факт из кода" : "Вывод анализа, не факт"}: {ORIGIN[node.origin]}.
        </p>
        {node.evidence.length > 0 && <Evidence items={node.evidence} repo={repo} projectId={projectId} ids={ids} />}
        <Link to={`/tasks/new?project=${projectId}&node=${encodeURIComponent(`atlas:arch/${node.id}`)}`} className="mr-2 mt-3 inline-flex h-10 items-center gap-2 rounded-control bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-strong" data-testid="map-new-task">
          <RiTaskLine size={17} aria-hidden />
          Создать задачу
        </Link>
        {fileNode && (
          <Link to={`/projects/${projectId}/map?layer=files&focus=${encodeURIComponent(fileNode)}`} className="mt-3 inline-flex h-10 items-center gap-2 rounded-control border border-line px-4 text-sm font-semibold hover:border-brand-soft hover:bg-brand-wash" data-testid="arch-to-files">
            <RiNodeTree size={17} aria-hidden />
            Показать в файлах
          </Link>
        )}
      </section>

      {docs.length > 0 && (
        <section className="mt-4">
          <h3 className="mb-1.5 text-sm font-bold">
            Документы <span className="font-normal text-muted">{docs.length}</span>
          </h3>
          <ul className="space-y-1" data-testid="arch-docs">
            {docs.slice(0, 12).map((d) => (
              <li key={d.path} className="text-sm">
                <Place path={d.path} repo={repo} projectId={projectId} ids={ids}>
                  {d.title}
                </Place>
                <span className="block truncate text-xs text-muted">
                  {d.path} · {d.reason === "inside" ? "в папке узла" : "ссылается на его код"}
                </span>
              </li>
            ))}
          </ul>
          {docs.length > 12 && <p className="mt-1 text-xs text-muted">и ещё {docs.length - 12}</p>}
        </section>
      )}

      {node.tech && node.tech.length > 0 && (
        <section className="mt-4">
          <h3 className="mb-1.5 text-sm font-bold">Технологии</h3>
          <div className="flex flex-wrap gap-1.5">{node.tech.map((t) => <Tag key={t}>{t}</Tag>)}</div>
        </section>
      )}

      {routes.length > 0 && (
        <section className="mt-4">
          <h3 className="mb-1.5 text-sm font-bold">
            Маршруты <span className="font-normal text-muted">{routes.length}</span>
          </h3>
          <ul className="space-y-0.5" data-testid="arch-routes">
            {(allRoutes ? routes : routes.slice(0, 10)).map((r, n) => (
              <li key={n} className="flex gap-2 text-xs">
                <span className="w-12 shrink-0 font-bold text-muted">{r.method === "*" ? "ЛЮБОЙ" : r.method}</span>
                <Place path={r.file} line={r.line} repo={repo} projectId={projectId} ids={ids}>
                  {r.path}
                </Place>
              </li>
            ))}
          </ul>
          {routes.length > 10 && !allRoutes && (
            <button type="button" onClick={() => setAllRoutes(true)} className="mt-1 text-sm font-semibold text-brand hover:underline">
              Показать все ({routes.length})
            </button>
          )}
        </section>
      )}

      {node.tables && node.tables.length > 0 && (
        <section className="mt-4">
          <h3 className="mb-1.5 text-sm font-bold">
            Таблицы <span className="font-normal text-muted">{node.tables.length}</span>
          </h3>
          <div className="flex flex-wrap gap-1.5" data-testid="arch-tables">{node.tables.slice(0, 60).map((t) => <Tag key={t}>{t}</Tag>)}</div>
          {node.tables.length > 60 && <p className="mt-1 text-xs text-muted">и ещё {node.tables.length - 60}</p>}
        </section>
      )}

      {list("Использует", out, 0)}
      {list("Используется", into, 10_000)}
      {!shown.length && <p className="mt-4 text-sm text-muted">Связей с другими частями анализ не нашёл.</p>}
    </div>
  );
}

const WHEN = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const ERRORS: Record<string, string> = {
  github_rate_limited: "GitHub временно ограничил число запросов. Обновите данные проекта позже.",
  github_unauthorized: "GitHub больше не даёт доступ. Подключите GitHub заново в настройках.",
  github_forbidden: "У приложения Atlas нет доступа к содержимому этого репозитория.",
  github_unavailable: "GitHub не ответил. Обновите данные проекта позже.",
};

/** What the analysis did for a repository: when, on which commit, how much it read, what it could not do. */
export function AnalysisSummary({ a }: { a: ArchStatusDto }) {
  const s = a.stats;
  return (
    <div className="text-sm" data-testid="arch-summary">
      {a.status === "running" && <p className="font-semibold text-amber-700">Идёт анализ кода…</p>}
      {a.status === "failed" && <p className="font-semibold text-danger">Анализ не удался. {ERRORS[a.error ?? ""] ?? "Обновите данные проекта, чтобы повторить."}</p>}
      {a.status === "none" && <p className="text-muted">Код этого репозитория ещё не анализировался. Обновите данные на странице проекта.</p>}
      {s && (
        <>
          <p className="text-muted">
            {a.current ? "Соответствует импортированному коммиту" : "Построено по предыдущему коммиту"}
            {a.commit ? ` ${a.commit.slice(0, 7)}` : ""}
            {a.analyzedAt ? ` · ${WHEN.format(new Date(a.analyzedAt))}` : ""}
          </p>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
            {(
              [
                ["Прочитано файлов", `${s.analysed.toLocaleString("ru-RU")} из ${s.files.toLocaleString("ru-RU")}`],
                ["Импортов разобрано", s.imports.toLocaleString("ru-RU")],
                ["Маршрутов API", s.routes.toLocaleString("ru-RU")],
                ["Вызовов сопоставлено", `${s.matchedCalls} из ${s.calls}`],
                ["Таблиц", String(s.tables)],
                ["Загружено сейчас", `${s.fetched}, без изменений ${s.reused}`],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted">{k}</dt>
                <dd className="font-medium">{v}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {a.notes.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-muted">
          {a.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
