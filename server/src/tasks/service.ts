import {
  ErrorCode,
  TASK_FLOW,
  archNodeId,
  type ArchModel,
  type TaskContextDto,
  type TaskDetailDto,
  type TaskDto,
  type TaskEventDto,
  type TaskInput,
  type TaskPatch,
  type TaskStatus,
} from "@atlas/shared";
import { and, asc, desc, eq, inArray, isNull, max, or, sql } from "drizzle-orm";
import type { AnalysisService } from "../analysis/service.js";
import type { Db } from "../db/client.js";
import { agentTokenProjects, agentTokens, projects, sourceFiles, sources, taskEvents, tasks } from "../db/schema.js";
import { fail } from "../lib/errors.js";

type Task = typeof tasks.$inferSelect;
export type Actor = { kind: "owner"; userId: string } | { kind: "agent"; userId: string; tokenId: string };

const notFound = () => fail(ErrorCode.NotFound, 404, "Task not found.");
const under = (p: string, dir: string) => p === dir || p.startsWith(dir + "/");
const CONTEXT_FILES = 300;

/**
 * Tasks (stage 7). Only the owner of the project sees and changes its tasks; an agent acts on a task only when the
 * task is given to its key and the key may work on tasks in that project (checked here, on every call).
 */
export class TaskService {
  constructor(
    private readonly db: Db,
    private readonly analysis: AnalysisService,
  ) {}

  /** The task if this person owns its project; «not found» otherwise. */
  async own(userId: string, taskId: string): Promise<Task> {
    const [row] = await this.db
      .select({ t: tasks })
      .from(tasks)
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .where(and(eq(tasks.id, taskId), eq(projects.ownerId, userId)));
    if (!row) throw notFound();
    return row.t;
  }

  /** The task if it is given to this agent key and the key may still work on tasks in its project. */
  async forAgent(tokenId: string, userId: string, taskId: string): Promise<Task> {
    const [row] = await this.db
      .select({ t: tasks })
      .from(tasks)
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .innerJoin(agentTokenProjects, and(eq(agentTokenProjects.projectId, tasks.projectId), eq(agentTokenProjects.tokenId, tokenId), eq(agentTokenProjects.tasks, true)))
      .where(and(eq(tasks.id, taskId), eq(projects.ownerId, userId), eq(tasks.assigneeTokenId, tokenId)));
    if (!row) throw notFound();
    return row.t;
  }

  /** Agent keys of this person that may work on tasks in the project. */
  async assignable(userId: string, projectId: string) {
    return this.db
      .select({ id: agentTokens.id, name: agentTokens.name })
      .from(agentTokens)
      .innerJoin(agentTokenProjects, eq(agentTokenProjects.tokenId, agentTokens.id))
      .where(and(eq(agentTokens.userId, userId), isNull(agentTokens.revokedAt), eq(agentTokenProjects.projectId, projectId), eq(agentTokenProjects.tasks, true)))
      .orderBy(asc(agentTokens.name));
  }

  private async models(projectId: string): Promise<ArchModel[]> {
    return (await this.analysis.models(projectId)).map((m) => m.model);
  }

  /** Nodes and paths must be parts of this project: nothing from another project slips into a task. */
  private async checkScope(userId: string, projectId: string, input: { nodes?: string[]; paths?: string[]; assignee?: string | null }) {
    if (input.nodes?.length) {
      const known = new Set((await this.models(projectId)).flatMap((m) => m.nodes.map((n) => archNodeId(n.id))));
      if (input.nodes.some((n) => !known.has(n))) throw fail(ErrorCode.Validation, 400, "Unknown node.", { fields: ["nodes"] });
    }
    if (input.paths?.length) {
      const found = await this.db
        .select({ path: sourceFiles.path })
        .from(sourceFiles)
        .innerJoin(sources, eq(sources.id, sourceFiles.sourceId))
        .where(and(eq(sources.projectId, projectId), inArray(sourceFiles.path, input.paths)));
      if (new Set(found.map((f) => f.path)).size !== new Set(input.paths).size) throw fail(ErrorCode.Validation, 400, "Unknown path.", { fields: ["paths"] });
    }
    if (input.assignee) {
      const ok = (await this.assignable(userId, projectId)).some((a) => a.id === input.assignee);
      if (!ok) throw fail(ErrorCode.Validation, 400, "This agent key may not work on tasks in this project.", { fields: ["assignee"] });
    }
  }

  async create(userId: string, input: TaskInput): Promise<TaskDto> {
    const [p] = await this.db.select({ id: projects.id }).from(projects).where(and(eq(projects.id, input.project), eq(projects.ownerId, userId)));
    if (!p) throw fail(ErrorCode.NotFound, 404, "Project not found.");
    const nodes = [...new Set(input.nodes)], paths = [...new Set(input.paths)];
    await this.checkScope(userId, p.id, { nodes, paths, assignee: input.assignee });
    // The next number of the project; two tasks made at once retry on the unique index.
    for (let attempt = 0; ; attempt++) {
      try {
        const t = await this.db.transaction(async (tx) => {
          const [m] = await tx.select({ n: max(tasks.number) }).from(tasks).where(eq(tasks.projectId, p.id));
          const [row] = await tx
            .insert(tasks)
            .values({ projectId: p.id, number: (m?.n ?? 0) + 1, title: input.title, description: input.description, priority: input.priority, nodes, paths, allowDelete: input.allowDelete, assigneeTokenId: input.assignee, createdBy: userId })
            .returning();
          await tx.insert(taskEvents).values({ taskId: row!.id, actor: "owner", type: "created", data: { assigned: !!input.assignee } });
          return row!;
        });
        return (await this.dtos([t]))[0]!;
      } catch (err) {
        if (attempt < 3 && (err as { code?: string }).code === "23505") continue;
        throw err;
      }
    }
  }

  async list(userId: string, filter: { project?: string; status?: TaskStatus }): Promise<TaskDto[]> {
    const rows = await this.db
      .select({ t: tasks })
      .from(tasks)
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .where(and(eq(projects.ownerId, userId), filter.project ? eq(tasks.projectId, filter.project) : undefined, filter.status ? eq(tasks.status, filter.status) : undefined))
      .orderBy(desc(tasks.updatedAt))
      .limit(500);
    return this.dtos(rows.map((r) => r.t));
  }

  async detail(userId: string, taskId: string): Promise<TaskDetailDto> {
    const t = await this.own(userId, taskId);
    const [dto] = await this.dtos([t]);
    return { task: dto!, events: await this.events(t.id), context: await this.context(t), assignable: await this.assignable(userId, t.projectId) };
  }

  async update(userId: string, taskId: string, patch: TaskPatch): Promise<TaskDto> {
    const t = await this.own(userId, taskId);
    if (t.status === "done") throw fail(ErrorCode.Validation, 409, "A finished task is not changed.");
    const nodes = patch.nodes ? [...new Set(patch.nodes)] : undefined, paths = patch.paths ? [...new Set(patch.paths)] : undefined;
    await this.checkScope(userId, t.projectId, { nodes, paths, assignee: patch.assignee });
    const changed = (["title", "description", "priority", "allowDelete"] as const).filter((k) => patch[k] !== undefined && patch[k] !== t[k]);
    const scope = (nodes && JSON.stringify(nodes) !== JSON.stringify(t.nodes)) || (paths && JSON.stringify(paths) !== JSON.stringify(t.paths));
    const reassigned = patch.assignee !== undefined && patch.assignee !== t.assigneeTokenId;
    const [row] = await this.db
      .update(tasks)
      .set({
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
        ...(patch.allowDelete !== undefined ? { allowDelete: patch.allowDelete } : {}),
        ...(nodes ? { nodes } : {}),
        ...(paths ? { paths } : {}),
        ...(reassigned ? { assigneeTokenId: patch.assignee } : {}),
        updatedAt: new Date(),
      })
      .where(eq(tasks.id, t.id))
      .returning();
    if (changed.length || scope) await this.event(t.id, { kind: "owner", userId }, "edited", { fields: [...changed, ...(scope ? ["scope"] : [])] });
    if (reassigned) await this.event(t.id, { kind: "owner", userId }, "assigned", { agent: patch.assignee ? ((await this.assignable(userId, t.projectId)).find((a) => a.id === patch.assignee)?.name ?? null) : null });
    return (await this.dtos([row!]))[0]!;
  }

  /**
   * Moves a task along its life (TASK_FLOW). The owner may take any allowed step; returning for rework needs a
   * comment, so the agent knows what to change. An agent may only start the work and hand it in for review.
   */
  async move(actor: Actor, t: Task, to: TaskStatus, comment?: string): Promise<Task> {
    if (!TASK_FLOW[t.status].includes(to)) throw fail(ErrorCode.TaskTransition, 409, `A task cannot go from ${t.status} to ${to}.`);
    if (actor.kind === "agent" && !(to === "in_progress" || to === "review")) throw fail(ErrorCode.TaskTransition, 409, "Only the owner accepts or returns a task.");
    if (to === "rework" && !comment) throw fail(ErrorCode.Validation, 400, "Say what to change.", { fields: ["comment"] });
    // Conditional on the status read: two moves at once do not both happen.
    const [row] = await this.db.update(tasks).set({ status: to, updatedAt: new Date() }).where(and(eq(tasks.id, t.id), eq(tasks.status, t.status))).returning();
    if (!row) throw fail(ErrorCode.TaskTransition, 409, "The task changed meanwhile.");
    await this.event(t.id, actor, "status", { from: t.status, to, ...(comment ? { comment } : {}) });
    return row;
  }

  async event(taskId: string, actor: Actor, type: string, data: Record<string, unknown> = {}) {
    await this.db.insert(taskEvents).values({ taskId, actor: actor.kind, tokenId: actor.kind === "agent" ? actor.tokenId : null, type, data });
    await this.db.update(tasks).set({ updatedAt: new Date() }).where(eq(tasks.id, taskId));
  }

  async events(taskId: string): Promise<TaskEventDto[]> {
    const rows = await this.db
      .select({ e: taskEvents, name: agentTokens.name })
      .from(taskEvents)
      .leftJoin(agentTokens, eq(agentTokens.id, taskEvents.tokenId))
      .where(eq(taskEvents.taskId, taskId))
      .orderBy(asc(taskEvents.at));
    return rows.map(({ e, name }) => ({ actor: e.actor, agent: name ?? null, type: e.type, data: e.data, at: e.at.toISOString() }));
  }

  /** The area a task may change: its paths and the folders (or files) of its nodes. */
  async area(t: Task): Promise<string[]> {
    const byId = new Map((await this.models(t.projectId)).flatMap((m) => m.nodes.map((n) => [archNodeId(n.id), n] as const)));
    const out = new Set(t.paths);
    for (const id of t.nodes) {
      const p = byId.get(id)?.path;
      if (p !== undefined && p !== "") out.add(p);
    }
    // A path inside another one adds nothing.
    return [...out].filter((p, _, all) => !all.some((q) => q !== p && under(p, q))).sort();
  }

  async context(t: Task): Promise<TaskContextDto> {
    const models = await this.models(t.projectId);
    const byId = new Map(models.flatMap((m) => m.nodes.map((n) => [archNodeId(n.id), n] as const)));
    const nodes = t.nodes.map((id) => {
      const n = byId.get(id);
      const edges = models.flatMap((m) => m.edges.filter((e) => !e.rollup && n && (e.from === n.id || e.to === n.id)));
      const ref = (uuid: string) => {
        const o = byId.get(archNodeId(uuid));
        return { id: archNodeId(uuid), name: o?.name ?? "—", kind: o?.kind ?? "module" };
      };
      return {
        id,
        name: n?.name ?? "—",
        kind: n?.kind ?? "module",
        path: n?.path ?? null,
        uses: [...new Map(edges.filter((e) => e.from === n!.id).map((e) => [e.to, ref(e.to)])).values()],
        usedBy: [...new Map(edges.filter((e) => e.to === n!.id).map((e) => [e.from, ref(e.from)])).values()],
      };
    });
    const area = await this.area(t);
    const files = area.length
      ? await this.db
          .select({ id: sourceFiles.id, path: sourceFiles.path })
          .from(sourceFiles)
          .innerJoin(sources, eq(sources.id, sourceFiles.sourceId))
          .where(and(eq(sources.projectId, t.projectId), eq(sourceFiles.kind, "file"), or(...area.map((a) => sql`(${sourceFiles.path} = ${a} or starts_with(${sourceFiles.path}, ${a + "/"}))`))))
          .orderBy(asc(sourceFiles.path))
      : [];
    const uuids = new Set(t.nodes.map((n) => n.slice(11)));
    const docs = models
      .flatMap((m) => m.docs ?? [])
      .filter((d) => d.about.some((a) => uuids.has(a.node)) || area.some((a) => under(d.path, a) || (d.links ?? []).some((l) => under(l, a))))
      .slice(0, 40);
    const docFiles = docs.length
      ? await this.db
          .select({ id: sourceFiles.id, path: sourceFiles.path })
          .from(sourceFiles)
          .innerJoin(sources, eq(sources.id, sourceFiles.sourceId))
          .where(and(eq(sources.projectId, t.projectId), inArray(sourceFiles.path, docs.map((d) => d.path))))
      : [];
    return {
      nodes,
      files: files.slice(0, CONTEXT_FILES),
      filesTotal: files.length,
      docs: docs.map((d) => {
        const f = docFiles.find((x) => x.path === d.path);
        return { path: d.path, title: d.title, fileNode: f ? `atlas:file/${f.id}` : null };
      }),
    };
  }

  async dtos(rows: Task[]): Promise<TaskDto[]> {
    if (!rows.length) return [];
    const projectIds = [...new Set(rows.map((r) => r.projectId))];
    const ps = await this.db.select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, projectIds));
    const tokenIds = [...new Set(rows.map((r) => r.assigneeTokenId).filter((x): x is string => !!x))];
    const ts = tokenIds.length ? await this.db.select({ id: agentTokens.id, name: agentTokens.name, revokedAt: agentTokens.revokedAt }).from(agentTokens).where(inArray(agentTokens.id, tokenIds)) : [];
    const names = new Map<string, Map<string, { name: string; kind: string }>>();
    for (const pid of projectIds) names.set(pid, new Map((await this.models(pid)).flatMap((m) => m.nodes.map((n) => [archNodeId(n.id), { name: n.name, kind: n.kind }] as const))));
    return rows.map((r) => {
      const a = ts.find((x) => x.id === r.assigneeTokenId);
      return {
        id: r.id,
        number: r.number,
        project: { id: r.projectId, name: ps.find((p) => p.id === r.projectId)?.name ?? "" },
        title: r.title,
        description: r.description,
        priority: r.priority,
        status: r.status,
        nodes: r.nodes.map((id) => ({ id, name: names.get(r.projectId)?.get(id)?.name ?? "—", kind: names.get(r.projectId)?.get(id)?.kind ?? "module" })),
        paths: r.paths,
        allowDelete: r.allowDelete,
        assignee: a ? { id: a.id, name: a.name, revoked: !!a.revokedAt } : null,
        git: { baseBranch: r.baseBranch, baseCommit: r.baseCommit, branch: r.branch, headCommit: r.headCommit, pr: r.prNumber && r.prUrl ? { number: r.prNumber, url: r.prUrl } : null },
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      };
    });
  }
}
