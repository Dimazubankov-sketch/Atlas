import { ARCH_VERSION, DOCS_SEARCH_MAX, ErrorCode, archNodeId, nodeId, type ArchDoc, type ArchModel, type ArchNodeDetailDto, type ArchNodeKind, type ArchRefDto, type ArchStatusDto, type DocHitDto, type DocsDto, type FileContextDto } from "@atlas/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { sourceAnalyses, sourceBlobFacts, sourceFiles, sources } from "../db/schema.js";
import { GithubError, type GithubClient } from "../github/client.js";
import { fail } from "../lib/errors.js";
import { assemble, type TreeEntry } from "./assemble.js";
import { extract, readable, type FileFacts } from "./extract.js";

type Source = typeof sources.$inferSelect;

/**
 * Version of what is read from one file (extract.ts). Separate from ARCH_VERSION: a change in how the facts are put
 * together (assemble.ts) redoes the model from the stored facts without reading every file from GitHub again.
 */
export const FACTS_VERSION = 2;

/** A file larger than this is generated or data, not code a person wrote: it is not read. */
export const MAX_FILE_BYTES = 400_000;
/** At most this many files of one repository are read; the rest is reported, not silently dropped. */
export const MAX_FILES = 6000;
const FETCH_AT_ONCE = 6;
const STALE_MS = 15 * 60 * 1000;
const INSERT_BATCH = 200;

/**
 * Code analysis of a repository (stage 4): reads the files the tree lists, keeps what each one says by blob, and
 * builds the architecture from all of them. It runs after every import, in the same background job.
 *
 * Incremental by construction: contents are fetched only for blobs the previous analyses have not read, so a new
 * commit costs as many requests as it changed files.
 */
export class AnalysisService {
  constructor(private readonly db: Db) {}

  /**
   * Says whether the commit being imported needs an analysis, and if so marks it as running. Called before the
   * import reports the tree as ready, so nobody sees a new tree with an analysis that has not started.
   */
  async claim(sourceId: string, headSha: string): Promise<boolean> {
    const prev = await this.db.query.sourceAnalyses.findFirst({ where: eq(sourceAnalyses.sourceId, sourceId) });
    if (prev?.status === "ready" && prev.headSha === headSha && prev.version === ARCH_VERSION) return false;
    // Two refreshes of one repository do not analyse it twice at once.
    if (prev?.status === "running" && Date.now() - prev.startedAt.getTime() < STALE_MS) return false;
    const started = new Date();
    await this.db
      .insert(sourceAnalyses)
      .values({ sourceId, status: "running", version: ARCH_VERSION, startedAt: started })
      .onConflictDoUpdate({ target: sourceAnalyses.sourceId, set: { status: "running", error: null, startedAt: started } });
    return true;
  }

  /**
   * Analyses the imported tree of a claimed repository. Never throws: a failure is recorded, the previous
   * architecture stays, and the import that called it is still a success.
   */
  async run(client: GithubClient, token: string, sourceId: string): Promise<void> {
    try {
      const s = await this.db.query.sources.findFirst({ where: eq(sources.id, sourceId) });
      if (!s?.headSha) throw new Error("no imported commit");
      const model = await this.analyse(client, token, s);
      await this.db.update(sourceAnalyses).set({ status: "ready", headSha: s.headSha, version: ARCH_VERSION, model, error: null, analyzedAt: new Date() }).where(eq(sourceAnalyses.sourceId, s.id));
    } catch (err) {
      const code = err instanceof GithubError ? `github_${err.kind}` : "analysis_failed";
      await this.db.update(sourceAnalyses).set({ status: "failed", error: code }).where(eq(sourceAnalyses.sourceId, sourceId));
    }
  }

  private async analyse(client: GithubClient, token: string, s: Source): Promise<ArchModel> {
    const t0 = Date.now();
    const rows = await this.db.select({ path: sourceFiles.path, kind: sourceFiles.kind, size: sourceFiles.size, sha: sourceFiles.blobSha }).from(sourceFiles).where(eq(sourceFiles.sourceId, s.id));
    const tree: TreeEntry[] = rows.map((r) => ({ path: r.path, kind: r.kind }));
    let wanted = rows.filter((r) => r.kind === "file" && r.sha && readable(r.path) && (r.size ?? 0) <= MAX_FILE_BYTES);
    const tooLarge = rows.filter((r) => r.kind === "file" && readable(r.path) && (r.size ?? 0) > MAX_FILE_BYTES).length;
    // Manifests first: without them nothing else can be placed.
    wanted.sort((a, b) => Number(readable(a.path) === "code") - Number(readable(b.path) === "code") || a.path.localeCompare(b.path));
    const over = Math.max(0, wanted.length - MAX_FILES);
    wanted = wanted.slice(0, MAX_FILES);

    // What earlier analyses already read (by blob, this version of the reading).
    const shas = [...new Set(wanted.map((r) => r.sha!))];
    const known = new Map<string, FileFacts>();
    for (let i = 0; i < shas.length; i += 1000) {
      const part = await this.db
        .select({ sha: sourceBlobFacts.blobSha, facts: sourceBlobFacts.facts })
        .from(sourceBlobFacts)
        .where(and(eq(sourceBlobFacts.sourceId, s.id), eq(sourceBlobFacts.version, FACTS_VERSION), inArray(sourceBlobFacts.blobSha, shas.slice(i, i + 1000))));
      for (const r of part) known.set(r.sha, r.facts);
    }
    const reused = known.size;

    // The rest is fetched, a few at a time. One path per blob is enough: the facts of a text do not depend on
    // where it lies, only on what kind of file it is (and two files with the same contents are the same kind).
    const missing = new Map<string, string>();
    for (const r of wanted) if (!known.has(r.sha!) && !missing.has(r.sha!)) missing.set(r.sha!, r.path);
    const todo = [...missing];
    const fresh: { sourceId: string; blobSha: string; version: number; facts: FileFacts }[] = [];
    let unread = 0;
    const worker = async () => {
      for (let job = todo.pop(); job; job = todo.pop()) {
        const [sha, path] = job;
        let text: string | null;
        try {
          text = await client.blob(token, s.fullName, sha);
        } catch (err) {
          // One file that cannot be read (removed meanwhile, too large for the API) does not stop the analysis;
          // no access, a limit or GitHub being away does.
          if (err instanceof GithubError && err.kind === "not_found") text = null;
          else throw err;
        }
        if (text === null) unread++;
        const facts = text === null ? {} : extract(path, text);
        known.set(sha, facts);
        fresh.push({ sourceId: s.id, blobSha: sha, version: FACTS_VERSION, facts });
      }
    };
    await Promise.all(Array.from({ length: FETCH_AT_ONCE }, worker));
    for (let i = 0; i < fresh.length; i += INSERT_BATCH) {
      await this.db
        .insert(sourceBlobFacts)
        .values(fresh.slice(i, i + INSERT_BATCH))
        .onConflictDoUpdate({ target: [sourceBlobFacts.sourceId, sourceBlobFacts.blobSha], set: { version: ARCH_VERSION, facts: sqlExcluded("facts") } });
    }
    // Facts of blobs the repository no longer has.
    if (shas.length) {
      const all = await this.db.select({ sha: sourceBlobFacts.blobSha }).from(sourceBlobFacts).where(eq(sourceBlobFacts.sourceId, s.id));
      const keep = new Set(shas);
      const gone = all.map((r) => r.sha).filter((x) => !keep.has(x));
      for (let i = 0; i < gone.length; i += 1000) await this.db.delete(sourceBlobFacts).where(and(eq(sourceBlobFacts.sourceId, s.id), inArray(sourceBlobFacts.blobSha, gone.slice(i, i + 1000))));
    } else await this.db.delete(sourceBlobFacts).where(eq(sourceBlobFacts.sourceId, s.id));

    const facts = new Map<string, FileFacts>();
    for (const r of wanted) facts.set(r.path, known.get(r.sha!) ?? {});
    const built = assemble(s.id, tree, facts);
    const notes = [...built.notes];
    if (over) notes.unshift(`Репозиторий очень большой: прочитано ${MAX_FILES.toLocaleString("ru-RU")} файлов, ещё ${over.toLocaleString("ru-RU")} не вошли в анализ.`);
    if (tooLarge) notes.push(`Файлы крупнее ${Math.round(MAX_FILE_BYTES / 1000)} КБ не читаются (их ${tooLarge}): обычно это сгенерированный код или данные.`);
    if (s.truncated) notes.unshift("GitHub отдал только часть дерева репозитория: архитектура построена по этой части.");
    const { counters, ...model } = built;
    return {
      ...model,
      notes,
      stats: { files: rows.filter((r) => r.kind === "file").length, analysed: wanted.length - unread, skipped: over + tooLarge + unread, ...counters, fetched: fresh.length, reused, ms: Date.now() - t0 },
    };
  }

  /** The state of the analysis of each repository, in the order given. */
  async status(list: Pick<Source, "id" | "headSha">[]): Promise<{ dto: ArchStatusDto; model: ArchModel | null }[]> {
    if (!list.length) return [];
    const rows = await this.db.select().from(sourceAnalyses).where(inArray(sourceAnalyses.sourceId, list.map((s) => s.id)));
    return list.map((s) => {
      const a = rows.find((r) => r.sourceId === s.id);
      // A model of an older version of the analysis is still shown until the next import redoes it.
      const model = a?.model ?? null;
      const counts: Partial<Record<ArchNodeKind, number>> = {};
      for (const n of model?.nodes ?? []) counts[n.kind] = (counts[n.kind] ?? 0) + 1;
      const stale = a?.status === "running" && Date.now() - a.startedAt.getTime() >= STALE_MS;
      return {
        model,
        dto: {
          source: nodeId("source", s.id),
          status: !a ? "none" : stale ? "failed" : a.status === "failed" && !model ? "failed" : a.status,
          commit: a?.headSha ?? null,
          current: !!a && !!model && a.headSha === s.headSha && a.version === ARCH_VERSION,
          analyzedAt: a?.analyzedAt?.toISOString() ?? null,
          error: stale ? "analysis_failed" : (a?.error ?? null),
          stats: model?.stats ?? null,
          notes: model?.notes ?? [],
          counts,
        },
      };
    });
  }

  /** Everything known about one architecture node of a project's repositories. */
  async node(projectId: string, uuid: string): Promise<ArchNodeDetailDto> {
    const srcs = await this.db.select().from(sources).where(eq(sources.projectId, projectId));
    const rows = srcs.length ? await this.db.select().from(sourceAnalyses).where(inArray(sourceAnalyses.sourceId, srcs.map((s) => s.id))) : [];
    for (const a of rows) {
      const node = a.model?.nodes.find((n) => n.id === uuid);
      if (!node || !a.model) continue;
      const s = srcs.find((x) => x.id === a.sourceId)!;
      const byId = new Map(a.model.nodes.map((n) => [n.id, n]));
      const relations = a.model.edges
        .filter((e) => e.from === uuid || e.to === uuid)
        .map((e) => {
          const other = byId.get(e.from === uuid ? e.to : e.from)!;
          return { direction: e.from === uuid ? ("out" as const) : ("in" as const), kind: e.kind, other: { id: other.id, name: other.name, kind: other.kind }, weight: e.weight, confidence: e.confidence, origin: e.origin, evidence: e.evidence, rollup: !!e.rollup };
        })
        .sort((x, y) => y.weight - x.weight);
      const [file] = node.path ? await this.db.select({ id: sourceFiles.id }).from(sourceFiles).where(and(eq(sourceFiles.sourceId, s.id), eq(sourceFiles.path, node.path))) : [];
      // Documents about it: the ones in its folder first, then the ones that point at it.
      const about = (a.model.docs ?? [])
        .flatMap((d) => d.about.filter((x) => x.node === uuid).map((x) => ({ path: d.path, title: d.title, reason: x.reason })))
        .sort((x, y) => (x.reason === y.reason ? x.path.length - y.path.length || x.path.localeCompare(y.path) : x.reason === "inside" ? -1 : 1))
        .slice(0, 40);
      const docFiles = about.length
        ? await this.db.select({ id: sourceFiles.id, path: sourceFiles.path }).from(sourceFiles).where(and(eq(sourceFiles.sourceId, s.id), inArray(sourceFiles.path, about.map((d) => d.path))))
        : [];
      const docs = about.map((d) => ({ ...d, fileNode: (() => { const r = docFiles.find((x) => x.path === d.path); return r ? nodeId("file", r.id) : null; })() }));
      return { node, docs, repo: { fullName: s.fullName, htmlUrl: s.htmlUrl, branch: s.branch, commit: a.headSha }, fileNode: file ? nodeId("file", file.id) : null, relations };
    }
    throw fail(ErrorCode.NotFound, 404, "Architecture node not found.");
  }

  /** The analysed models of a project's repositories. */
  async models(projectId: string) {
    const srcs = await this.db.select().from(sources).where(eq(sources.projectId, projectId));
    const rows = srcs.length ? await this.db.select({ sourceId: sourceAnalyses.sourceId, headSha: sourceAnalyses.headSha, model: sourceAnalyses.model }).from(sourceAnalyses).where(inArray(sourceAnalyses.sourceId, srcs.map((s) => s.id))) : [];
    return rows.filter((r) => r.model).map((r) => ({ sourceId: r.sourceId, commit: r.headSha, model: r.model! }));
  }

  /** Documents as the lists show them: their file on the map and the parts of the architecture they are about. */
  private async hits(sourceId: string, model: ArchModel, list: { doc: ArchDoc; headings: DocHitDto["headings"]; reason?: DocHitDto["reason"] }[]): Promise<DocHitDto[]> {
    if (!list.length) return [];
    const rows = await this.db.select({ id: sourceFiles.id, path: sourceFiles.path }).from(sourceFiles).where(and(eq(sourceFiles.sourceId, sourceId), inArray(sourceFiles.path, list.map((d) => d.doc.path))));
    const byId = new Map(model.nodes.map((n) => [n.id, n]));
    return list.map(({ doc, headings, reason }) => {
      const r = rows.find((x) => x.path === doc.path);
      const about: ArchRefDto[] = doc.about.flatMap((a) => { const n = byId.get(a.node); return n ? [{ id: archNodeId(n.id), name: n.name, kind: n.kind }] : []; }).slice(0, 6);
      return { path: doc.path, title: doc.title, fileNode: r ? nodeId("file", r.id) : null, headings, ...(reason ? { reason } : {}), about };
    });
  }

  /**
   * The documents of a project (stage 5). Without words: all of them, by path. With words: those whose title, path
   * or a section contains every word (any case), the title first; the matching sections come along. Only what the
   * analysis keeps is searched (titles, sections, paths): Atlas stores no text of the documents.
   */
  async docs(projectId: string, query: string): Promise<DocsDto> {
    const models = await this.models(projectId);
    const words = query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
    const found: { sourceId: string; model: ArchModel; doc: ArchDoc; headings: DocHitDto["headings"]; score: number }[] = [];
    for (const { sourceId, model } of models) {
      for (const doc of model.docs ?? []) {
        if (!words.length) {
          found.push({ sourceId, model, doc, headings: [], score: 0 });
          continue;
        }
        const title = doc.title.toLowerCase(), path = doc.path.toLowerCase();
        const secs = doc.headings.map((h) => h[0].toLowerCase());
        if (!words.every((w) => title.includes(w) || path.includes(w) || secs.some((s) => s.includes(w)))) continue;
        const headings = doc.headings.filter((h, i) => words.some((w) => secs[i]!.includes(w))).slice(0, 6);
        const score = words.filter((w) => title.includes(w)).length * 4 + words.filter((w) => path.slice(path.lastIndexOf("/") + 1).includes(w)).length * 2 + (headings.length ? 1 : 0);
        found.push({ sourceId, model, doc, headings, score });
      }
    }
    found.sort((a, b) => b.score - a.score || a.doc.path.split("/").length - b.doc.path.split("/").length || a.doc.path.localeCompare(b.doc.path));
    const limit = words.length ? DOCS_SEARCH_MAX : 300;
    const shown = found.slice(0, limit);
    const hit = new Map<string, DocHitDto>();
    for (const { sourceId, model } of models) {
      const mine = shown.filter((f) => f.sourceId === sourceId);
      (await this.hits(sourceId, model, mine)).forEach((h, i) => hit.set(`${sourceId}:${mine[i]!.doc.path}`, h));
    }
    const docs = shown.map((f) => hit.get(`${f.sourceId}:${f.doc.path}`)!);
    return { docs, total: found.length, analysed: models.length > 0 };
  }

  /**
   * Where a file or folder of the imported tree stands: the deepest part of the architecture that holds it, and the
   * documents near it (in its folder, or linking to it or to anything inside it).
   */
  async fileContext(projectId: string, fileId: string): Promise<FileContextDto> {
    const [f] = await this.db
      .select({ sourceId: sourceFiles.sourceId, path: sourceFiles.path, kind: sourceFiles.kind })
      .from(sourceFiles)
      .innerJoin(sources, eq(sources.id, sourceFiles.sourceId))
      .where(and(eq(sourceFiles.id, fileId), eq(sources.projectId, projectId)));
    if (!f) throw fail(ErrorCode.NotFound, 404, "File not found.");
    const [a] = await this.db.select({ model: sourceAnalyses.model }).from(sourceAnalyses).where(eq(sourceAnalyses.sourceId, f.sourceId));
    const model = a?.model;
    if (!model) return { arch: null, docs: [] };
    const under = (p: string, dir: string) => dir === "" || p === dir || p.startsWith(dir + "/");
    const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
    const home = model.nodes.filter((n) => n.path !== undefined && n.kind !== "api" && under(f.path, n.path)).sort((x, y) => y.path!.length - x.path!.length)[0];
    const folder = f.kind === "dir" ? f.path : dirOf(f.path);
    const near: { doc: ArchDoc; headings: DocHitDto["headings"]; reason: "inside" | "links" }[] = [];
    for (const doc of model.docs ?? []) {
      if (doc.path === f.path) continue;
      // Inside: a document of this folder (for a folder: anywhere in it, nearest first).
      if (f.kind === "dir" ? under(doc.path, folder) : dirOf(doc.path) === folder) near.push({ doc, headings: [], reason: "inside" });
      else if ((doc.links ?? []).some((l) => under(l, f.path))) near.push({ doc, headings: [], reason: "links" });
    }
    near.sort((x, y) => (x.reason === y.reason ? x.doc.path.split("/").length - y.doc.path.split("/").length || x.doc.path.localeCompare(y.doc.path) : x.reason === "inside" ? -1 : 1));
    return {
      arch: home ? { id: archNodeId(home.id), name: home.name, kind: home.kind } : null,
      docs: await this.hits(f.sourceId, model, near.slice(0, 100)),
    };
  }

  /** Ids of the architecture nodes of these repositories (to check that a saved view names real nodes). */
  async nodeIds(sourceIds: string[]): Promise<Set<string>> {
    if (!sourceIds.length) return new Set();
    const rows = await this.db.select({ model: sourceAnalyses.model }).from(sourceAnalyses).where(inArray(sourceAnalyses.sourceId, sourceIds));
    return new Set(rows.flatMap((r) => r.model?.nodes.map((n) => n.id) ?? []));
  }
}

/** In an upsert: the value this insert carried. */
const sqlExcluded = (column: string) => sql.raw(`excluded.${column}`);
