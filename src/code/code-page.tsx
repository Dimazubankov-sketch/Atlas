import { FILE_VIEW_MAX_BYTES, type FileContentDto, type ProjectDto } from "@atlas/shared";
import { RiArrowLeftSLine, RiCodeSSlashLine, RiExternalLinkLine, RiFileTextLine, RiNodeTree } from "@remixicon/react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, errorText } from "../api";
import { PageTitle } from "../pages";
import { ProjectFrame, useFiles, useProject } from "../project-pages";
import { Alert, Card, cx } from "../ui";
import { TOKEN_CLASS, highlight, langOf, type Token } from "./highlight";
import { ArchLink, NearDocs, useFileContext } from "./docs";
import { Markdown } from "./markdown";

// Stage 5: the code of the imported commit, read in Atlas. The contents come from GitHub each time (Atlas keeps
// the structure, not the code); the address names the file by its id, the lines by ?line=12 or ?line=12-20.

const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");
const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
/** A relative path of a document, resolved against its folder; null when it leaves the repository. */
export function resolvePath(from: string, href: string): string | null {
  const parts = (href.startsWith("/") ? [] : dirOf(from).split("/")).concat(href.split("/"));
  const out: string[] = [];
  for (const s of parts) {
    if (!s || s === ".") continue;
    if (s === "..") {
      if (!out.length) return null;
      out.pop();
    } else out.push(decodeURIComponent(s));
  }
  return out.join("/");
}

/** The lines asked for by the address: "12" or "12-20". */
function lineRange(v: string | null): [number, number] | null {
  const m = /^(\d{1,7})(?:-(\d{1,7}))?$/.exec(v ?? "");
  if (!m) return null;
  const a = Number(m[1]), b = Number(m[2] ?? m[1]);
  return [Math.min(a, b), Math.max(a, b)];
}

/** A link to a file of the project in Atlas's code view (the file is named by its id, never by its path). */
export const codeHref = (projectId: string, fileId: string, line?: number | null) => `/projects/${projectId}/code/${fileId}${line ? `?line=${line}` : ""}`;

/** path → file id of the project's imported tree, for links that know only a path (evidence, documents). */
export function useFileIds(projectId: string) {
  const project = useProject(projectId);
  const files = useFiles(projectId, project.data?.source);
  return useMemo(() => new Map((files.data ?? []).filter((f) => f.kind === "file").map((f) => [f.path, f.id])), [files.data]);
}

/** One line of code: its tokens coloured, or the plain text. */
export function CodeLine({ text, tokens }: { text: string; tokens?: Token[] }) {
  if (!tokens || !text) return <>{text || " "}</>;
  return (
    <>
      {tokens.map(([k, t], i) => (k ? <span key={i} className={TOKEN_CLASS[k]}>{t}</span> : t))}
    </>
  );
}

const bytes = (n: number | null) => (n === null ? "" : n < 1024 ? `${n} Б` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} КБ` : `${(n / 1024 / 1024).toFixed(1)} МБ`);

export function CodePage() {
  const { id = "", file = "" } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const range = lineRange(params.get("line"));
  const section = Number(params.get("section")) || null;
  const q = useQuery({ queryKey: ["projects", id, "code", file], queryFn: () => api<FileContentDto>("GET", `/projects/${id}/files/${file}/content`), staleTime: 5 * 60_000, retry: false });
  const ids = useFileIds(id);
  const context = useFileContext(id, file);
  const isDoc = /\.(md|mdx|markdown)$/i.test(q.data?.path ?? "");
  const [source, setSource] = useState(false);
  const shown = isDoc && !source && !range;
  const lines = useMemo(() => {
    const l = q.data?.text?.split("\n") ?? [];
    if (l.length && l[l.length - 1] === "") l.pop();
    return l;
  }, [q.data?.text]);
  const tokens = useMemo(() => (shown || !q.data ? null : highlight(lines, langOf(q.data.path))), [lines, shown, q.data]);

  // The lines asked for come into view once the text is there.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!range || !q.data?.text) return;
    box.current?.querySelector(`[data-line="${range[0]}"]`)?.scrollIntoView({ block: "center" });
  }, [range?.[0], q.data?.text]); // eslint-disable-line react-hooks/exhaustive-deps
  // A section of a document asked for: its heading comes to the top.
  const doc = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!section || !q.data?.text) return;
    doc.current?.querySelector(`[data-line="${section}"]`)?.scrollIntoView({ block: "start" });
  }, [section, q.data?.text]);

  return (
    <ProjectFrame id={id}>
      {(p) => {
        if (q.isPending) return <p className="text-muted">Загрузка файла…</p>;
        if (q.isError) return <Alert>{errorText(q.error)}</Alert>;
        const f = q.data;
        const ref = f.repo.commit ?? f.repo.branch;
        const github = `${f.repo.htmlUrl}/blob/${encodeURIComponent(ref)}/${enc(f.path)}${range ? `#L${range[0]}${range[1] !== range[0] ? `-L${range[1]}` : ""}` : ""}`;
        return (
          <Card
            title={f.path.slice(f.path.lastIndexOf("/") + 1)}
            description={`${f.path} · ${f.repo.fullName}${f.repo.commit ? ` · ${f.repo.commit.slice(0, 7)}` : ""}${f.language ? ` · ${f.language}` : ""}${f.size !== null ? ` · ${bytes(f.size)}` : ""}`}
            action={
              f.repo.htmlUrl&&<a href={github} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-control border border-line px-3 text-sm font-semibold hover:border-brand-soft hover:bg-brand-wash" data-testid="code-github">
                <RiExternalLinkLine size={16} aria-hidden />
                GitHub
              </a>
            }
          >
            <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
              <Link to={`/projects/${p.id}/files`} className="inline-flex h-9 items-center gap-1 rounded-control px-2 font-semibold text-muted hover:bg-brand-wash hover:text-ink">
                <RiArrowLeftSLine size={18} aria-hidden />
                Структура файлов
              </Link>
              <Link to={`/projects/${p.id}/map?layer=files&focus=${encodeURIComponent(`atlas:file/${f.id}`)}`} className="inline-flex h-9 items-center gap-1.5 rounded-control px-2 font-semibold text-muted hover:bg-brand-wash hover:text-ink" data-testid="code-on-map">
                <RiNodeTree size={16} aria-hidden />
                На карте
              </Link>
              {context.data?.arch && <ArchLink projectId={p.id} arch={context.data.arch} className="h-9 rounded-control px-2 text-muted hover:bg-brand-wash hover:text-ink" />}
              {isDoc && !range && (
                <span className="ml-auto inline-flex rounded-full border border-line p-0.5" role="tablist" aria-label="Вид документа">
                  {[
                    [false, "Документ", RiFileTextLine],
                    [true, "Текст", RiCodeSSlashLine],
                  ].map(([v, label, Icon]) => {
                    const I = Icon as typeof RiFileTextLine;
                    return (
                      <button key={String(v)} type="button" role="tab" aria-selected={source === v} onClick={() => setSource(v as boolean)} className={cx("inline-flex h-8 items-center gap-1 rounded-full px-3 font-semibold", source === v ? "bg-brand text-white" : "text-muted hover:text-ink")}>
                        <I size={15} aria-hidden />
                        {label as string}
                      </button>
                    );
                  })}
                </span>
              )}
            </div>
            {f.text === null ? (
              <p className="rounded-control bg-brand-wash px-4 py-3 text-[15px] text-muted" data-testid="code-unavailable">
                {f.reason === "too_large"
                  ? `Файл больше ${Math.round(FILE_VIEW_MAX_BYTES / 1_000_000)} МБ: Atlas его не показывает. Откройте его на GitHub.`
                  : f.reason === "binary"
                    ? "Это не текстовый файл (изображение, архив или другие данные). Откройте его на GitHub."
                    : "Это не файл."}
              </p>
            ) : shown ? (
              <article ref={doc} className="max-w-3xl" data-testid="code-doc">
                <Markdown
                  text={f.text}
                  resolve={(href) => resolvePath(f.path, href)}
                  isPath={(text) => ids.has(text)}
                  onPath={(path) => {
                    const target = ids.get(path) ?? ids.get(`${path.replace(/\/$/, "")}/README.md`);
                    if (target) navigate(codeHref(p.id, target));
                    else navigate(`/projects/${p.id}/files`);
                  }}
                />
              </article>
            ) : (
              <div ref={box} className="overflow-x-auto rounded-lg border border-line bg-[#fbfaff]" data-testid="code-view" data-highlighted={tokens ? "" : undefined}>
                <table className="w-full border-collapse font-mono text-[13px] leading-[1.55]">
                  <tbody>
                    {lines.map((text, i) => {
                      const n = i + 1;
                      const lit = range && n >= range[0] && n <= range[1];
                      return (
                        <tr key={n} data-line={n} className={lit ? "bg-amber-100/80" : undefined} data-lit={lit || undefined}>
                          <td className="w-px select-none whitespace-nowrap border-r border-line px-3 text-right align-top text-faint">
                            <Link to={`?line=${n}`} replace className="hover:text-brand" aria-label={`Строка ${n}`}>
                              {n}
                            </Link>
                          </td>
                          <td className="whitespace-pre px-3 align-top text-ink">
                            <CodeLine text={text} tokens={tokens?.[i]} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {lines.length > 0 && lines.length > 3000 && <p className="px-3 py-2 text-xs text-muted">{lines.length.toLocaleString("ru-RU")} строк</p>}
              </div>
            )}
            {context.data && context.data.docs.length > 0 && (
              <div className="mt-2 border-t border-line pt-1">
                <NearDocs projectId={p.id} docs={context.data.docs} limit={5} />
              </div>
            )}
          </Card>
        );
      }}
    </ProjectFrame>
  );
}

/** «Код» in the main menu: the projects whose code can be read. */
export function CodeIndexPage() {
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api<{ projects: ProjectDto[] }>("GET", "/projects").then((r) => r.projects) });
  return (
    <>
      <PageTitle title="Код" subtitle="Код подключённых репозиториев: структура, файлы и документы. Читается с GitHub по импортированному коммиту." />
      {projects.isError && <Alert>{errorText(projects.error)}</Alert>}
      {projects.data?.length === 0 && (
        <Card>
          <p className="text-[15px] text-muted">
            Проектов пока нет.{" "}
            <Link to="/projects/new" className="font-semibold text-brand hover:underline">
              Создайте первый
            </Link>{" "}
            и подключите репозиторий.
          </p>
        </Card>
      )}
      <ul className="grid gap-4 sm:grid-cols-2" data-testid="code-projects">
        {projects.data?.map((p) => (
          <li key={p.id}>
            <Link to={p.source ? `/projects/${p.id}/files` : `/projects/${p.id}/import`} className="flex h-full items-center gap-4 rounded-card border border-line bg-white p-5 shadow-card hover:border-brand-soft">
              <span className={cx("grid h-12 w-12 shrink-0 place-items-center rounded-full", p.source ? "bg-linear-to-br from-brand-soft to-brand text-white" : "bg-brand-wash text-faint")}>
                <RiCodeSSlashLine size={24} aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[17px] font-bold">{p.name}</span>
                <span className="block truncate text-sm text-muted">{p.source ? `${p.source.fullName} · ${p.source.fileCount.toLocaleString("ru-RU")} файлов` : "Репозиторий не подключён"}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
