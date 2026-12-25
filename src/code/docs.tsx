import type { ArchRefDto, DocHitDto, DocsDto, FileContextDto } from "@atlas/shared";
import { RiBookOpenLine, RiNodeTree, RiSearchLine, RiShapesLine } from "@remixicon/react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api, errorText } from "../api";
import { NodeBall } from "../map/map-panel";
import { ProjectFrame } from "../project-pages";
import { Alert, Card, cx } from "../ui";

// Stage 5: the project's documents. Found by their titles, sections and paths (what the analysis keeps; Atlas stores
// no text), shown next to the code and the map: a document opens in the code view, a section at its heading, a part
// of the architecture on the map. People and agents are not part of this: documents describe the project.

const fileIdOf = (fileNode: string) => fileNode.slice(fileNode.indexOf("/") + 1);
/** A document in Atlas's code view, optionally at a section (the line of its heading). */
export const docHref = (projectId: string, fileNode: string, section?: number) => `/projects/${projectId}/code/${fileIdOf(fileNode)}${section ? `?section=${section}` : ""}`;
/** A part of the architecture on the map. */
export const archHref = (projectId: string, id: string) => `/projects/${projectId}/map?layer=architecture&focus=${encodeURIComponent(id)}`;

export function useFileContext(projectId: string, fileId: string | null) {
  return useQuery({
    queryKey: ["projects", projectId, "file-context", fileId],
    queryFn: () => api<FileContextDto>("GET", `/projects/${projectId}/files/${fileId}/context`),
    enabled: !!fileId,
    staleTime: 60_000,
    retry: false,
  });
}

/** The part of the architecture a file or folder belongs to, as a link to it on the map. */
export function ArchLink({ projectId, arch, className }: { projectId: string; arch: ArchRefDto; className?: string }) {
  return (
    <Link to={archHref(projectId, arch.id)} className={cx("inline-flex min-w-0 items-center gap-1.5 font-semibold", className)} data-testid="to-arch">
      <RiShapesLine size={16} aria-hidden className="shrink-0" />
      <span className="truncate">В архитектуре: {arch.name}</span>
    </Link>
  );
}

/** One document in a list: its title (opens it), path, why it is here, its matching sections. */
function DocItem({ projectId, d, about = true }: { projectId: string; d: DocHitDto; about?: boolean }) {
  const title = <span className="font-semibold">{d.title}</span>;
  return (
    <li className="py-2" data-testid="doc-hit">
      {d.fileNode ? (
        <Link to={docHref(projectId, d.fileNode)} className="text-brand hover:underline">
          {title}
        </Link>
      ) : (
        title
      )}
      <span className="block truncate text-xs text-muted">
        {d.path}
        {d.reason && ` · ${d.reason === "inside" ? "в этой папке" : "ссылается сюда"}`}
      </span>
      {d.headings.length > 0 && (
        <ul className="mt-1 flex flex-wrap gap-1.5">
          {d.headings.map(([text, , line]) => (
            <li key={line}>
              {d.fileNode ? (
                <Link to={docHref(projectId, d.fileNode, line)} className="inline-block rounded-full bg-brand-wash px-2 py-[2px] text-xs font-medium text-ink hover:text-brand" data-testid="doc-section">
                  § {text}
                </Link>
              ) : (
                <span className="inline-block rounded-full bg-brand-wash px-2 py-[2px] text-xs">§ {text}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {about && d.about.length > 0 && (
        <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
          {d.about.slice(0, 4).map((a) => (
            <Link key={a.id} to={archHref(projectId, a.id)} className="inline-flex items-center gap-1 text-xs text-muted hover:text-brand">
              <NodeBall kind={a.kind} size={14} />
              {a.name}
            </Link>
          ))}
        </span>
      )}
    </li>
  );
}

/** Documents near a file or folder, for the map's panel and the code view. */
export function NearDocs({ projectId, docs, limit = 8 }: { projectId: string; docs: DocHitDto[]; limit?: number }) {
  const [all, setAll] = useState(false);
  if (!docs.length) return null;
  return (
    <section className="mt-4" data-testid="near-docs">
      <h3 className="mb-0.5 text-sm font-bold">
        Документы <span className="font-normal text-muted">{docs.length}</span>
      </h3>
      <ul className="divide-y divide-line/70">
        {(all ? docs : docs.slice(0, limit)).map((d) => (
          <DocItem key={d.path} projectId={projectId} d={d} about={false} />
        ))}
      </ul>
      {docs.length > limit && !all && (
        <button type="button" onClick={() => setAll(true)} className="mt-1 text-sm font-semibold text-brand hover:underline">
          Показать все ({docs.length})
        </button>
      )}
    </section>
  );
}

/** The map's panel for a folder or file of the files layer: where it stands in the architecture, its documents. */
export function FileContextPanel({ projectId, nodeId }: { projectId: string; nodeId: string }) {
  const q = useFileContext(projectId, nodeId.startsWith("atlas:file/") ? fileIdOf(nodeId) : null);
  if (!q.data) return null;
  return (
    <div data-testid="file-context">
      {q.data.arch && (
        <section className="mt-4">
          <h3 className="mb-1 text-sm font-bold">Часть архитектуры</h3>
          <Link to={archHref(projectId, q.data.arch.id)} className="inline-flex min-h-9 items-center gap-2 rounded-lg px-1 text-sm font-medium text-brand hover:bg-brand-wash" data-testid="to-arch">
            <NodeBall kind={q.data.arch.kind} size={22} />
            {q.data.arch.name}
          </Link>
        </section>
      )}
      <NearDocs projectId={projectId} docs={q.data.docs} />
    </div>
  );
}

/** «Документы» of a project: all of them, or those found by words. */
export function DocsPage() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get("q") ?? "");
  const [query, setQuery] = useState(text.trim());
  // Searching as one types, a moment after the last key.
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(text.trim());
      setParams(text.trim() ? { q: text.trim() } : {}, { replace: true });
    }, 250);
    return () => clearTimeout(t);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  const q = useQuery({
    queryKey: ["projects", id, "docs", query],
    queryFn: () => api<DocsDto>("GET", `/projects/${id}/docs${query ? `?q=${encodeURIComponent(query)}` : ""}`),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
  return (
    <ProjectFrame id={id}>
      {(p) => (
        <Card title="Документы" description="Документы Markdown из репозитория: поиск по заголовкам, разделам и путям. Открываются в Atlas.">
          <div className="relative mb-3">
            <RiSearchLine size={18} className="absolute left-3.5 top-3.5 text-faint" aria-hidden />
            <input
              type="search"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Найти документ или раздел"
              aria-label="Найти документ или раздел"
              className="h-11 w-full rounded-control border border-line bg-white pl-10 pr-3.5 text-[15px] outline-none focus:border-brand focus:ring-4 focus:ring-brand-tint/70"
              data-testid="docs-search"
            />
          </div>
          {q.isError && <Alert>{errorText(q.error)}</Alert>}
          {q.data && !q.data.analysed && (
            <p className="rounded-control bg-brand-wash px-4 py-3 text-[15px] text-muted">
              {p.source ? "Документы появятся, когда закончится анализ кода." : "Подключите репозиторий: документы берутся из него."}
            </p>
          )}
          {q.data?.analysed && (
            <>
              <p className="mb-1 text-sm text-muted" data-testid="docs-total">
                {query ? (q.data.total ? `Найдено: ${q.data.total}${q.data.total > q.data.docs.length ? `, показаны первые ${q.data.docs.length}` : ""}` : "Ничего не найдено. Ищутся заголовки, разделы и пути документов, не их текст.") : `Всего документов: ${q.data.total}`}
              </p>
              <ul className={cx("divide-y divide-line/70", q.isFetching && "opacity-70")} data-testid="docs-list">
                {q.data.docs.map((d) => (
                  <DocItem key={d.path} projectId={p.id} d={d} />
                ))}
              </ul>
            </>
          )}
          <p className="mt-4 flex flex-wrap gap-4 text-sm">
            <Link to={`/projects/${p.id}/files`} className="inline-flex items-center gap-1 font-semibold text-muted hover:text-brand">
              <RiNodeTree size={16} aria-hidden />
              Структура файлов
            </Link>
            <Link to={`/projects/${p.id}/map?layer=architecture`} className="inline-flex items-center gap-1 font-semibold text-muted hover:text-brand">
              <RiBookOpenLine size={16} aria-hidden />
              Архитектура на карте
            </Link>
          </p>
        </Card>
      )}
    </ProjectFrame>
  );
}
