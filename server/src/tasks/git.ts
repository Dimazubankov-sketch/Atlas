import {
  CHANGE_TOTAL_MAX_BYTES,
  ErrorCode,
  TASK_BRANCH_PREFIX,
  type ChangeInput,
  type ReportInput,
  type TaskDiffDto,
  type TaskGitDto,
} from "@atlas/shared";
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { sources, tasks } from "../db/schema.js";
import type { GithubAccounts } from "../github/accounts.js";
import { GithubError } from "../github/client.js";
import { diffHunks } from "../lib/diff.js";
import { fail } from "../lib/errors.js";
import { findSecrets, protectedPath } from "./secrets.js";
import type { Actor, TaskService } from "./service.js";

type Task = typeof tasks.$inferSelect;

const under = (p: string, dir: string) => p === dir || p.startsWith(dir + "/");
const DIFF_FILES_MAX = 100;

/** A change refused before anything reached GitHub: the reason is for the agent and the history, never a secret. */
const refuse = (reason: string) => fail(ErrorCode.ChangeRefused, 422, reason);

/**
 * Git for tasks (stage 7). The agent never gets GitHub credentials: it hands Atlas the files, Atlas checks them
 * against the task and writes them to the task's own branch with the owner's GitHub access. Only branches named
 * atlas/task-… are ever written, only forward (never forced), never the main branch; a pull request is opened only
 * by the owner, and merging and releasing stay on GitHub with the owner.
 */
export class TaskGit {
  constructor(
    private readonly db: Db,
    private readonly gh: GithubAccounts | null,
    private readonly tasksSvc: TaskService,
  ) {}

  private github(): GithubAccounts {
    if (!this.gh) throw fail(ErrorCode.GithubNotConfigured, 503, "GitHub is not configured on this server.");
    return this.gh;
  }

  private async source(t: Task) {
    const s = await this.db.query.sources.findFirst({ where: eq(sources.projectId, t.projectId), orderBy: asc(sources.createdAt) });
    if (!s) throw refuse("У проекта нет подключённого репозитория.");
    return s;
  }

  /** The owner's GitHub access, with GitHub's answers turned into what the person and the agent can act on. */
  private async as<T>(userId: string, fn: (token: string, client: GithubAccounts["client"]) => Promise<T>): Promise<T> {
    const gh = this.github();
    try {
      return await gh.withToken(userId, (token) => fn(token, gh.client));
    } catch (err) {
      if (err instanceof GithubError && err.kind === "forbidden") throw fail(ErrorCode.GithubWriteForbidden, 403, "The GitHub app may not write to this repository.");
      if (err instanceof GithubError && err.kind === "conflict") throw fail(ErrorCode.BranchConflict, 409, "The task branch changed outside Atlas.");
      throw err;
    }
  }

  /** The one place a branch name is checked before anything is written: Atlas's own task branches only. */
  private static assertTaskBranch(branch: string | null, t: Task): string {
    if (!branch || !branch.startsWith(TASK_BRANCH_PREFIX) || !branch.startsWith(`${TASK_BRANCH_PREFIX}${t.number}-`)) throw fail(ErrorCode.BranchConflict, 409, "Not a task branch.");
    return branch;
  }

  /** The task's branch, made from the head of the main branch the first time work starts. */
  async start(actor: Actor, t: Task): Promise<Task> {
    if (t.branch) return t;
    const s = await this.source(t);
    const branch = `${TASK_BRANCH_PREFIX}${t.number}-${t.id.slice(0, 8)}`;
    const base = await this.as(actor.userId, async (token, c) => {
      const head = await c.branchHead(token, s.fullName, s.branch);
      await c.createBranch(token, s.fullName, TaskGit.assertTaskBranch(branch, t), head.commit);
      return head.commit;
    });
    const [row] = await this.db.update(tasks).set({ baseBranch: s.branch, baseCommit: base, branch, headCommit: base, updatedAt: new Date() }).where(eq(tasks.id, t.id)).returning();
    await this.tasksSvc.event(t.id, actor, "branch", { branch, base });
    return row!;
  }

  /**
   * One commit of the agent's changes on the task branch. Refused, with nothing written, when a file is outside the
   * task's area, is protected, would be deleted without the owner's leave, holds something like a secret, is not
   * text or is too large, or when the branch moved outside Atlas.
   */
  async propose(actor: Actor, t: Task, input: ChangeInput): Promise<{ commit: string; files: number }> {
    try {
      return await this.commit(actor, t, input);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === ErrorCode.ChangeRefused || code === ErrorCode.BranchConflict) await this.tasksSvc.event(t.id, actor, "refused", { reason: (err as Error).message });
      throw err;
    }
  }

  private async commit(actor: Actor, t: Task, input: ChangeInput) {
    if (t.status !== "in_progress") throw refuse("Задача не в работе: сначала start_task.");
    const branch = TaskGit.assertTaskBranch(t.branch, t);
    const area = await this.tasksSvc.area(t);
    if (!area.length) throw refuse("У задачи не указана область: владелец должен выбрать узлы, файлы или папки.");
    const paths = input.files.map((f) => f.path);
    if (new Set(paths).size !== paths.length) throw refuse("Один и тот же файл указан дважды.");
    let total = 0;
    for (const f of input.files) {
      if (!area.some((a) => under(f.path, a))) throw refuse(`Файл вне области задачи: ${f.path}.`);
      const guarded = protectedPath(f.path);
      if (guarded) throw refuse(`Этот файл Atlas не меняет (${guarded}): ${f.path}.`);
      if (f.delete) {
        if (f.content !== undefined) throw refuse(`Для удаления не нужно содержимое: ${f.path}.`);
        if (!t.allowDelete) throw refuse(`Удалять файлы в этой задаче нельзя: ${f.path}. Владелец может разрешить это в задаче.`);
        continue;
      }
      if (f.content === undefined) throw refuse(`Нет содержимого: ${f.path}.`);
      if (f.content.includes("\0")) throw refuse(`Не текстовый файл: ${f.path}.`);
      total += Buffer.byteLength(f.content);
      const secrets = findSecrets(f.content);
      if (secrets.length) throw refuse(`Похоже на секрет (${secrets[0]!.kind}) в ${f.path}, строка ${secrets[0]!.line}. Секреты в репозиторий не записываются.`);
    }
    if (total > CHANGE_TOTAL_MAX_BYTES) throw refuse("Слишком большие изменения за один раз.");
    const s = await this.source(t);
    const result = await this.as(actor.userId, async (token, c) => {
      // The branch must be where Atlas left it: anything else is a change Atlas did not check.
      const head = await c.branchHead(token, s.fullName, branch);
      if (head.commit !== t.headCommit) throw fail(ErrorCode.BranchConflict, 409, "Ветка задачи изменилась вне Atlas: изменения не записаны.");
      const tree = await c.tree(token, s.fullName, head.tree);
      const existing = new Map(tree.tree.filter((e) => e.type === "blob").map((e) => [e.path, e.sha]));
      for (const f of input.files) if (f.delete && !existing.has(f.path)) throw refuse(`Удалять нечего: ${f.path} нет в ветке.`);
      const entries: { path: string; sha: string | null }[] = [];
      for (const f of input.files) entries.push({ path: f.path, sha: f.delete ? null : await c.createBlob(token, s.fullName, f.content!) });
      const changed = entries.filter((e) => e.sha !== existing.get(e.path) && !(e.sha === null && !existing.has(e.path)));
      if (!changed.length) throw refuse("Изменений нет: файлы такие же, как в ветке.");
      const newTree = await c.createTree(token, s.fullName, head.tree, changed);
      const message = `${input.message}\n\nAtlas task #${t.number}`;
      const commit = await c.createCommit(token, s.fullName, message, newTree, head.commit);
      await c.advanceBranch(token, s.fullName, branch, commit);
      return {
        commit,
        added: changed.filter((e) => e.sha && !existing.has(e.path)).length,
        modified: changed.filter((e) => e.sha && existing.has(e.path)).length,
        deleted: changed.filter((e) => !e.sha).length,
      };
    });
    await this.db.update(tasks).set({ headCommit: result.commit, updatedAt: new Date() }).where(and(eq(tasks.id, t.id), eq(tasks.headCommit, t.headCommit!)));
    const files = result.added + result.modified + result.deleted;
    await this.tasksSvc.event(t.id, actor, "commit", { commit: result.commit, files, added: result.added, modified: result.modified, deleted: result.deleted, message: input.message.slice(0, 200) });
    return { commit: result.commit, files };
  }

  /** The agent's report: what it did and the tests it ran (as it says). The task then waits for the owner. */
  async report(actor: Actor, t: Task, input: ReportInput) {
    if (t.status !== "in_progress") throw refuse("Отчёт сдаётся по задаче в работе.");
    await this.tasksSvc.event(t.id, actor, "report", { summary: input.summary, tests: input.tests });
    return this.tasksSvc.move(actor, t, "review");
  }

  /** What the task branch changed against where it began: file by file, with the lines. */
  async diff(userId: string, t: Task): Promise<TaskDiffDto> {
    if (!t.branch || !t.baseCommit || !t.headCommit || t.baseCommit === t.headCommit) return { base: t.baseCommit, head: t.headCommit, files: [] };
    const s = await this.source(t);
    return this.as(userId, async (token, c) => {
      const [a, b] = await Promise.all([c.commitTree(token, s.fullName, t.baseCommit!), c.commitTree(token, s.fullName, t.headCommit!)]);
      const [ta, tb] = await Promise.all([c.tree(token, s.fullName, a), c.tree(token, s.fullName, b)]);
      const before = new Map(ta.tree.filter((e) => e.type === "blob").map((e) => [e.path, e.sha]));
      const after = new Map(tb.tree.filter((e) => e.type === "blob").map((e) => [e.path, e.sha]));
      const paths = [...new Set([...before.keys(), ...after.keys()])].filter((p) => before.get(p) !== after.get(p)).sort().slice(0, DIFF_FILES_MAX);
      const files: TaskDiffDto["files"] = [];
      for (const path of paths) {
        const status = !before.has(path) ? "added" : !after.has(path) ? "deleted" : "modified";
        const [x, y] = await Promise.all([before.has(path) ? c.blob(token, s.fullName, before.get(path)!) : "", after.has(path) ? c.blob(token, s.fullName, after.get(path)!) : ""]);
        if (x === null || y === null) {
          files.push({ path, status, additions: 0, deletions: 0, hunks: null, note: "binary" });
          continue;
        }
        const d = diffHunks(x, y);
        files.push(d ? { path, status, additions: d.additions, deletions: d.deletions, hunks: d.hunks } : { path, status, additions: 0, deletions: 0, hunks: null, note: "too_large" });
      }
      return { base: t.baseCommit, head: t.headCommit, files };
    });
  }

  /** Checks on the branch head, the pull request's state, and whether the branch is still what Atlas made. */
  async state(userId: string, t: Task): Promise<TaskGitDto> {
    if (!t.branch || !t.headCommit) return { checks: [], pr: null, baseMoved: false, foreign: false };
    const s = await this.source(t);
    return this.as(userId, async (token, c) => {
      const [runs, head, main, pr] = await Promise.all([
        c.checkRuns(token, s.fullName, t.headCommit!).catch(() => ({ check_runs: [] })),
        c.branchHead(token, s.fullName, t.branch!).catch(() => null),
        c.branchHead(token, s.fullName, t.baseBranch ?? s.branch).catch(() => null),
        t.prNumber ? c.pull(token, s.fullName, t.prNumber).catch(() => null) : Promise.resolve(null),
      ]);
      return {
        checks: runs.check_runs.map((r) => ({ name: r.name, status: r.status, conclusion: r.conclusion, url: r.html_url })),
        pr: pr ? { number: pr.number, url: pr.html_url, state: pr.state, merged: pr.merged, mergeable: pr.mergeable } : null,
        baseMoved: !!main && main.commit !== t.baseCommit,
        foreign: !!head && head.commit !== t.headCommit,
      };
    });
  }

  /**
   * The pull request, opened only by the owner (after the password) for a task waiting for review or done, and
   * only when the branch is exactly what Atlas wrote. Atlas never merges it.
   */
  async pullRequest(userId: string, t: Task): Promise<Task> {
    if (t.prNumber) throw fail(ErrorCode.TaskTransition, 409, "The pull request is already open.");
    if (!(t.status === "review" || t.status === "done")) throw fail(ErrorCode.TaskTransition, 409, "A pull request is opened for a task under review.");
    const branch = TaskGit.assertTaskBranch(t.branch, t);
    if (!t.headCommit || t.headCommit === t.baseCommit) throw refuse("В ветке задачи нет изменений.");
    const s = await this.source(t);
    const events = await this.tasksSvc.events(t.id);
    const report = [...events].reverse().find((e) => e.type === "report");
    const body = [
      t.description.trim(),
      report ? `### Отчёт агента\n\n${String(report.data.summary ?? "")}` : "",
      `---\nСоздано Atlas по задаче #${t.number}. Изменения прошли проверку владельцем в Atlas. Слияние и выпуск — только владельцем.`,
    ]
      .filter(Boolean)
      .join("\n\n");
    const pr = await this.as(userId, async (token, c) => {
      const head = await c.branchHead(token, s.fullName, branch);
      if (head.commit !== t.headCommit) throw fail(ErrorCode.BranchConflict, 409, "Ветка задачи изменилась вне Atlas: Pull Request не создан.");
      return c.createPull(token, s.fullName, { title: `Atlas #${t.number}: ${t.title}`.slice(0, 250), head: branch, base: t.baseBranch ?? s.branch, body: body.slice(0, 60_000) });
    });
    const [row] = await this.db.update(tasks).set({ prNumber: pr.number, prUrl: pr.html_url, updatedAt: new Date() }).where(eq(tasks.id, t.id)).returning();
    await this.tasksSvc.event(t.id, { kind: "owner", userId }, "pull_request", { number: pr.number });
    return row!;
  }
}
