import {
  ErrorCode,
  FILE_VIEW_MAX_BYTES,
  fileLanguage,
  nodeId,
  type FileContentDto,
  type FileEntryDto,
  type GraphEdgeDto,
  type GraphNodeDto,
  type ProjectDto,
  type ProjectGraphDto,
  type ProjectInput,
  type SourceDto,
} from "@atlas/shared";
import { and, asc, desc, eq, lt, ne, or, sql } from "drizzle-orm";
import type { Db } from "./db/client.js";
import { projects, sourceFiles, sources } from "./db/schema.js";
import { githubFail, type GithubAccounts } from "./github/accounts.js";
import type { AnalysisService } from "./analysis/service.js";
import { GithubError, type GithubRepo, type GithubTreeEntry } from "./github/client.js";
import { AppError, fail } from "./lib/errors.js";

type Project = typeof projects.$inferSelect;
type Source = typeof sources.$inferSelect;

/** Above this many entries the tree is cut and marked truncated (GitHub itself stops near 100 000). */
export const MAX_ENTRIES = 50_000;
/** An import that has run this long is assumed dead (server restart) and may be started again. */
const STALE_IMPORT_MS = 10 * 60_000;
const INSERT_BATCH = 1000;

const notFound = () => fail(ErrorCode.NotFound, 404, "Project not found.");

const toSourceDto = (s: Source): SourceDto => ({
  id: s.id,
  kind: s.kind,
  repoId: s.repoId,
  fullName: s.fullName,
  htmlUrl: s.htmlUrl,
  description: s.description,
  private: s.private,
  defaultBranch: s.defaultBranch,
  branch: s.branch,
  headSha: s.headSha,
  languages: s.languages,
  topics: s.topics,
  license: s.license,
  pushedAt: s.pushedAt?.toISOString() ?? null,
  sizeKb: s.sizeKb,
  status: s.status,
  error: s.error,
  fileCount: s.fileCount,
  dirCount: s.dirCount,
  truncated: s.truncated,
  lastSyncedAt: s.lastSyncedAt?.toISOString() ?? null,
  updatedAt: s.updatedAt.toISOString(),
});

const toProjectDto = (p: Project, s: Source | null | undefined): ProjectDto => ({
  id: p.id,
  name: p.name,
  description: p.description,
  visibility: p.visibility,
  createdAt: p.createdAt.toISOString(),
  updatedAt: p.updatedAt.toISOString(),
  source: s ? toSourceDto(s) : null,
});

const repoFields = (r: GithubRepo) => ({
  fullName: r.full_name,
  htmlUrl: r.html_url,
  description: r.description ?? "",
  private: r.private,
  defaultBranch: r.default_branch,
  topics: r.topics ?? [],
  license: r.license ? (r.license.spdx_id && r.license.spdx_id !== "NOASSERTION" ? r.license.spdx_id : r.license.name) : null,
  pushedAt: r.pushed_at ? new Date(r.pushed_at) : null,
  sizeKb: r.size,
});

/** GitHub lists files only; folders are implied by their paths. Adds every parent folder. */
export function treeEntries(tree: GithubTreeEntry[]) {
  const out = new Map<string, { path: string; kind: "file" | "dir" | "submodule"; size: number | null; blobSha: string | null }>();
  for (const e of tree) {
    const kind = e.type === "tree" ? "dir" : e.type === "commit" ? "submodule" : "file";
    out.set(e.path, { path: e.path, kind, size: kind === "file" ? (e.size ?? null) : null, blobSha: kind === "dir" ? null : e.sha });
    for (let i = e.path.indexOf("/"); i > 0; i = e.path.indexOf("/", i + 1)) {
      const dir = e.path.slice(0, i);
      if (!out.has(dir)) out.set(dir, { path: dir, kind: "dir", size: null, blobSha: null });
    }
  }
  return [...out.values()];
}

/**
 * Every query is scoped by the owner: another user's project is reported as "not found", never as "forbidden",
 * so ids cannot be probed. Team access (stage 8) will replace ownerScope with a permission check.
 */
export class ProjectService {
  constructor(
    private readonly db: Db,
    private readonly github: GithubAccounts | null,
    /** Code analysis (stage 4), run after every import in the same background job. */
    private readonly analysis: AnalysisService | null = null,
  ) {}

  /** The project if this person owns it; "not found" otherwise (also used by the map, map.ts). */
  async own(userId: string, projectId: string): Promise<Project> {
    const p = await this.db.query.projects.findFirst({ where: and(eq(projects.id, projectId), eq(projects.ownerId, userId)) });
    if (!p) throw notFound();
    return p;
  }

  private sourceOf(projectId: string) {
    return this.db.query.sources.findFirst({ where: eq(sources.projectId, projectId), orderBy: asc(sources.createdAt) });
  }

  private gh(): GithubAccounts {
    if (!this.github) throw fail(ErrorCode.GithubNotConfigured, 503, "GitHub is not configured on this server.");
    return this.github;
  }

  async list(userId: string): Promise<ProjectDto[]> {
    const rows = await this.db
      .select({ p: projects, s: sources })
      .from(projects)
      .leftJoin(sources, eq(sources.projectId, projects.id))
      .where(eq(projects.ownerId, userId))
      .orderBy(desc(projects.updatedAt));
    const seen = new Set<string>();
    return rows.filter((r) => !seen.has(r.p.id) && seen.add(r.p.id)).map((r) => toProjectDto(r.p, r.s));
  }

  async create(userId: string, input: Required<ProjectInput>): Promise<ProjectDto> {
    const [p] = await this.db.insert(projects).values({ ownerId: userId, ...input }).returning();
    return toProjectDto(p!, null);
  }

  async get(userId: string, projectId: string): Promise<ProjectDto> {
    const p = await this.own(userId, projectId);
    return toProjectDto(p, await this.sourceOf(p.id));
  }

  async update(userId: string, projectId: string, input: Required<ProjectInput>): Promise<ProjectDto> {
    await this.own(userId, projectId);
    const [p] = await this.db.update(projects).set({ ...input, updatedAt: new Date() }).where(eq(projects.id, projectId)).returning();
    return toProjectDto(p!, await this.sourceOf(projectId));
  }

  /** The caller types the project name to confirm. Sources and imported trees go with it (cascade). */
  async remove(userId: string, projectId: string, confirmName: string) {
    const p = await this.own(userId, projectId);
    if (confirmName.trim() !== p.name) throw fail(ErrorCode.ConfirmationMismatch, 400, "Project name does not match.");
    await this.db.delete(projects).where(eq(projects.id, p.id));
  }

  /** Connects a repository the user can read through the Atlas GitHub App, then starts the first import. */
  async linkRepo(userId: string, projectId: string, repoId: number, branch?: string) {
    const p = await this.own(userId, projectId);
    if (await this.sourceOf(p.id)) throw fail(ErrorCode.SourceExists, 409, "The project already has a repository.");
    const gh = this.gh();
    let repo: GithubRepo;
    try {
      // With the user's token GitHub only answers for repositories both the user and the app installation can read.
      repo = await gh.withToken(userId, (t) => gh.client.repo(t, repoId));
    } catch (err) {
      githubFail(err);
    }
    const [s] = await this.db
      .insert(sources)
      .values({ projectId: p.id, repoId: repo.id, branch: branch ?? repo.default_branch, ...repoFields(repo) })
      .returning();
    const { done } = await this.startImport(userId, s!);
    return { source: toSourceDto((await this.sourceOf(p.id))!), done };
  }

  async unlink(userId: string, projectId: string) {
    await this.own(userId, projectId);
    await this.db.delete(sources).where(eq(sources.projectId, projectId));
  }

  /** Re-reads metadata and, if the branch moved, the tree. `done` settles when the import has finished (tests await it). */
  async sync(userId: string, projectId: string) {
    await this.own(userId, projectId);
    const s = await this.sourceOf(projectId);
    if (!s) throw notFound();
    this.gh();
    return this.startImport(userId, s);
  }

  /**
   * Claims the source with one conditional UPDATE (two clicks cannot run two imports), then imports in the
   * background. The request returns at once; the client polls the project for status.
   */
  private async startImport(userId: string, s: Source): Promise<{ done: Promise<void> }> {
    const staleBefore = new Date(Date.now() - STALE_IMPORT_MS);
    const [claimed] = await this.db
      .update(sources)
      .set({ status: "importing", error: null, updatedAt: new Date() })
      .where(and(eq(sources.id, s.id), or(ne(sources.status, "importing"), lt(sources.updatedAt, staleBefore))))
      .returning();
    if (!claimed) throw fail(ErrorCode.ImportInProgress, 409, "Import is already running.");
    const done = this.runImport(userId, claimed).catch(async (err) => {
      const code = err instanceof AppError ? err.code : err instanceof GithubError ? codeOf(err) : ErrorCode.Internal;
      // The previous tree and metadata stay as they were: a failed refresh never empties a project.
      await this.db.update(sources).set({ status: "failed", error: code, updatedAt: new Date() }).where(eq(sources.id, s.id));
    });
    // Wrapped: an async function returning the promise itself would make the caller wait for the whole import.
    return { done };
  }

  private async runImport(userId: string, s: Source) {
    const gh = this.gh();
    await gh.withToken(userId, async (token) => {
      const repo = await gh.client.repo(token, s.repoId);
      const languages = await gh.client.languages(token, repo.full_name);
      const meta = { ...repoFields(repo), languages, updatedAt: new Date() };

      let head: { commit: string; tree: string } | null = null;
      try {
        head = await gh.client.branchHead(token, repo.full_name, s.branch);
      } catch (err) {
        if (!(err instanceof GithubError && (err.kind === "not_found" || err.kind === "empty"))) throw err;
        // An empty repository has no branches at all; a missing branch in a non-empty one is an error.
        if (repo.size > 0) throw fail(ErrorCode.BranchNotFound, 404, "Branch not found.");
      }

      if (!head || (head.commit === s.headSha && s.lastSyncedAt)) {
        // The same commit may still lack an analysis (a failed one, or one made by an older version of it).
        const again = head ? ((await this.analysis?.claim(s.id, head.commit)) ?? false) : false;
        // Nothing new to read (empty repository or same commit): metadata only.
        const cleared = head ? {} : { headSha: null, fileCount: 0, dirCount: 0, truncated: false };
        await this.db
          .update(sources)
          .set({ ...meta, ...cleared, status: "ready", lastSyncedAt: new Date() })
          .where(eq(sources.id, s.id));
        if (!head) await this.db.delete(sourceFiles).where(eq(sourceFiles.sourceId, s.id));
        if (again) await this.analysis!.run(gh.client, token, s.id);
        return;
      }

      const tree = await gh.client.tree(token, repo.full_name, head.tree);
      let entries = treeEntries(tree.tree);
      const truncated = tree.truncated || entries.length > MAX_ENTRIES;
      entries = entries.slice(0, MAX_ENTRIES);
      const generation = s.generation + 1;
      // Marked as running before the tree is reported ready: a new tree is never shown with a finished old analysis.
      const analyse = (await this.analysis?.claim(s.id, head.commit)) ?? false;

      await this.db.transaction(async (tx) => {
        for (let i = 0; i < entries.length; i += INSERT_BATCH) {
          const batch = entries.slice(i, i + INSERT_BATCH).map((e) => ({
            sourceId: s.id,
            ...e,
            language: e.kind === "file" ? fileLanguage(e.path) : null,
            generation,
          }));
          // Upsert by path: a file that is still there keeps its id, so map nodes and links survive re-imports.
          await tx
            .insert(sourceFiles)
            .values(batch)
            .onConflictDoUpdate({
              target: [sourceFiles.sourceId, sourceFiles.path],
              set: {
                kind: sql`excluded.kind`,
                size: sql`excluded.size`,
                blobSha: sql`excluded.blob_sha`,
                language: sql`excluded.language`,
                generation: sql`excluded.generation`,
              },
            });
        }
        await tx.delete(sourceFiles).where(and(eq(sourceFiles.sourceId, s.id), lt(sourceFiles.generation, generation)));
        await tx
          .update(sources)
          .set({
            ...meta,
            headSha: head.commit,
            generation,
            truncated,
            fileCount: entries.filter((e) => e.kind !== "dir").length,
            dirCount: entries.filter((e) => e.kind === "dir").length,
            status: "ready",
            lastSyncedAt: new Date(),
          })
          .where(eq(sources.id, s.id));
      });
      // The tree is in and the repository is usable; the architecture follows. Its failure is its own state.
      if (analyse) await this.analysis!.run(gh.client, token, s.id);
    });
  }

  /** The whole tree in one response: paths stay out of URLs (and so out of access logs). */
  async files(userId: string, projectId: string): Promise<FileEntryDto[]> {
    await this.own(userId, projectId);
    const s = await this.sourceOf(projectId);
    if (!s) return [];
    const rows = await this.db
      .select({ id: sourceFiles.id, path: sourceFiles.path, kind: sourceFiles.kind, size: sourceFiles.size, language: sourceFiles.language })
      .from(sourceFiles)
      .where(eq(sourceFiles.sourceId, s.id))
      .orderBy(asc(sourceFiles.path));
    return rows;
  }

  /**
   * One file of the imported commit, for reading in Atlas (stage 5). The contents come from GitHub by the blob id the
   * import recorded, so they are exactly that commit's, and they are not kept: every opening asks GitHub again.
   * The file must belong to one of this person's projects (someone else's: «not found», like everything else).
   */
  async fileContent(userId: string, projectId: string, fileId: string): Promise<FileContentDto> {
    const p = await this.own(userId, projectId);
    const [row] = await this.db
      .select({ f: sourceFiles, s: sources })
      .from(sourceFiles)
      .innerJoin(sources, eq(sources.id, sourceFiles.sourceId))
      .where(and(eq(sourceFiles.id, fileId), eq(sources.projectId, p.id)));
    if (!row) throw fail(ErrorCode.NotFound, 404, "File not found.");
    const { f, s } = row;
    const base = { id: f.id, path: f.path, size: f.size, language: f.language, repo: { fullName: s.fullName, htmlUrl: s.htmlUrl, branch: s.branch, commit: s.headSha } };
    if (f.kind !== "file" || !f.blobSha) return { ...base, text: null, reason: "not_a_file" };
    if ((f.size ?? 0) > FILE_VIEW_MAX_BYTES) return { ...base, text: null, reason: "too_large" };
    const gh = this.gh();
    let text: string | null;
    try {
      text = await gh.withToken(userId, (token) => gh.client.blob(token, s.fullName, f.blobSha!));
    } catch (err) {
      // The usual GitHub answers: reconnect, rate limit, no access, unavailable.
      githubFail(err);
    }
    return text === null ? { ...base, text: null, reason: "binary" } : { ...base, text };
  }

  /** Map foundation: project → source → folders → files, with stable node ids and the Git location of each. */
  async graph(userId: string, projectId: string): Promise<ProjectGraphDto> {
    const p = await this.own(userId, projectId);
    const s = await this.sourceOf(p.id);
    const projectNode = nodeId("project", p.id);
    const nodes: GraphNodeDto[] = [{ id: projectNode, kind: "project", label: p.name }];
    const edges: GraphEdgeDto[] = [];
    if (!s) return { nodes, edges };

    const sourceNode = nodeId("source", s.id);
    nodes.push({ id: sourceNode, kind: "source", label: s.fullName });
    edges.push({ from: projectNode, to: sourceNode, kind: "contains" });
    const files = await this.files(userId, projectId);
    const byPath = new Map(files.map((f) => [f.path, nodeId(f.kind === "dir" ? "dir" : "file", f.id)]));
    for (const f of files) {
      const id = byPath.get(f.path)!;
      const slash = f.path.lastIndexOf("/");
      nodes.push({
        id,
        kind: f.kind === "dir" ? "dir" : "file",
        label: f.path.slice(slash + 1),
        ref: { repo: s.fullName, branch: s.branch, commit: s.headSha, path: f.path },
      });
      edges.push({ from: slash > 0 ? (byPath.get(f.path.slice(0, slash)) ?? sourceNode) : sourceNode, to: id, kind: "contains" });
    }
    return { nodes, edges };
  }
}

function codeOf(err: GithubError) {
  try {
    githubFail(err);
  } catch (e) {
    return e instanceof AppError ? e.code : ErrorCode.Internal;
  }
}
