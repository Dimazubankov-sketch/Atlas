import { MCP_PROTOCOL_VERSION, archNodeId, changeSchema, nodeId, reportSchema, type ArchNodeDetailDto, type McpTaskTool, type McpTool } from "@atlas/shared";
import { and, asc, eq, like, or } from "drizzle-orm";
import { z } from "zod";
import type { AnalysisService } from "../analysis/service.js";
import type { Db } from "../db/client.js";
import { sourceFiles, sources } from "../db/schema.js";
import { AppError } from "../lib/errors.js";
import type { ProjectService } from "../projects.js";
import type { TaskGit } from "../tasks/git.js";
import type { Actor, TaskService } from "../tasks/service.js";
import type { AgentAuth } from "./service.js";

// Atlas's MCP server (stage 6): JSON-RPC 2.0 over one POST endpoint (Streamable HTTP, JSON answers, no sessions).
// Every tool only reads, and only the projects of the agent's token. The agent gets the structure of a project:
// its architecture, dependencies, files, documents and code. It is never a node of that structure (decision 26).

const SERVER_INFO = { name: "atlas", title: "Atlas", version: "0.6.0" };
const INSTRUCTIONS =
  "Atlas describes software projects: their architecture (apps, services, packages, modules, APIs, databases and the " +
  "dependencies between them, found in the code), their files, documents and code. Start with list_projects, then " +
  "get_architecture for a project. Node ids look like atlas:arch/<uuid>. Everything is read-only and limited to the " +
  "projects this token was given. Facts marked 'inferred' are conclusions of the analysis, not facts from the code.";

/** Lines of a file returned at most per call, and characters. */
const READ_MAX_LINES = 2000;
const READ_MAX_CHARS = 200_000;
const LIST_MAX = 2000;

const project = z.string().describe("Project id (from list_projects).");
const node = z.string().describe("Architecture node id: atlas:arch/<uuid> (from get_architecture).");
const path = z.string().max(1000).describe("Path in the repository, with '/' and no leading slash.");

const TOOLS: Record<McpTool, { title: string; description: string; input: z.ZodObject }> = {
  list_projects: {
    title: "Projects",
    description: "The projects this agent may read: id, name, description, repository, and whether the architecture is analysed.",
    input: z.object({}),
  },
  get_architecture: {
    title: "Architecture of a project",
    description:
      "The architecture found in the project's code: nodes (app, service, package, module, api, database) with their parent, path and confidence, and the relations between them (depends_on, calls_api, uses_database) with their weight. No evidence; use get_node for that.",
    input: z.object({ project }),
  },
  get_node: {
    title: "One architecture node",
    description: "Everything known about one node: why it exists, its places in the code, routes, tables, documents about it, and every relation with the places in the code that show it.",
    input: z.object({ project, node }),
  },
  get_dependencies: {
    title: "Dependencies of a node",
    description: "What a node uses (out) and what uses it (in): the other node, the kind of relation, its weight and confidence. Without evidence.",
    input: z.object({ project, node, direction: z.enum(["out", "in", "both"]).default("both") }),
  },
  list_files: {
    title: "Files",
    description: `Files and folders of the imported repository, optionally under a folder and to a depth. At most ${LIST_MAX} entries.`,
    input: z.object({ project, path: path.optional().describe("A folder to list under; the whole repository when absent."), depth: z.number().int().min(1).max(50).optional() }),
  },
  read_file: {
    title: "Read a file",
    description: `The text of a file of the imported commit, read from GitHub. At most ${READ_MAX_LINES} lines per call: ask for start_line/end_line to read further.`,
    input: z.object({ project, path, start_line: z.number().int().min(1).optional(), end_line: z.number().int().min(1).optional() }),
  },
  get_file_context: {
    title: "Where a file stands",
    description: "For a file or folder: the deepest architecture node that holds it, and the documents near it (in its folder, or linking to it).",
    input: z.object({ project, path }),
  },
  search_docs: {
    title: "Search documents",
    description: "Markdown documents of the project whose title, path or a section contains every word; the matching sections and the architecture nodes each document is about. Without a query: all documents.",
    input: z.object({ project, query: z.string().max(200).default("") }),
  },
};

const task = z.uuid().describe("Task id (from list_tasks).");

/**
 * Stage 7: tools for the tasks given to this key. Listed and callable only for a key with the task right in some
 * project, and each call checks that this task is given to this key in such a project. The agent never gets GitHub
 * credentials: it hands Atlas the files, Atlas checks them and writes them to the task's own branch.
 */
const TASK_TOOLS: Record<McpTaskTool, { title: string; description: string; input: z.ZodObject; readOnly: boolean }> = {
  list_tasks: {
    title: "My tasks",
    description: "Tasks given to this agent that are not finished: id, project, title, priority, status. Statuses: created, in_progress, review (waiting for the owner), rework (returned with a comment).",
    input: z.object({ project: project.optional() }),
    readOnly: true,
  },
  get_task: {
    title: "One task",
    description:
      "Everything about a task: what to do, its area (the only files and folders you may change), whether deleting files is allowed, its architecture nodes and their dependencies, documents, the owner's comments when it was returned, the task branch. Read the code with read_file.",
    input: z.object({ task }),
    readOnly: true,
  },
  start_task: {
    title: "Start a task",
    description: "Marks the task in progress (also after rework) and makes its own branch from the main one the first time. Call before propose_changes.",
    input: z.object({ task }),
    readOnly: false,
  },
  propose_changes: {
    title: "Commit changes to the task branch",
    description:
      "Full new contents of changed files (or delete: true where the task allows deleting), committed as one commit on the task's own branch. Refused, with nothing written, for files outside the task's area, CI and Git files, environment and key files, anything that looks like a secret, binary or too large files, or a branch changed outside Atlas. Never touches the main branch.",
    input: changeSchema.extend({ task }),
    readOnly: false,
  },
  submit_report: {
    title: "Hand the task in for review",
    description: "What you did and the tests you ran (command, passed, short output). The task then waits for the owner, who reviews the diff and decides.",
    input: reportSchema.extend({ task }),
    readOnly: false,
  },
};

/** A refusal the agent sees as the result of its call (not a protocol error): a code it can act on. */
class ToolError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type Rpc = { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: Record<string, unknown> };
type RpcReply = { jsonrpc: "2.0"; id: string | number | null } & ({ result: unknown } | { error: { code: number; message: string; data?: unknown } });

export class McpServer {
  constructor(
    private readonly db: Db,
    private readonly projectsSvc: ProjectService,
    private readonly analysis: AnalysisService,
    private readonly log: (tokenId: string, tool: string, projectId: string | null, error: string | null) => Promise<void>,
    private readonly tasks: TaskService,
    private readonly git: TaskGit,
  ) {}

  /** One JSON-RPC message or a batch; null when nothing is to be answered (notifications only). */
  async handle(auth: AgentAuth, body: unknown): Promise<RpcReply | RpcReply[] | null> {
    if (Array.isArray(body)) {
      if (!body.length || body.length > 20) return err(null, -32600, "Invalid request.");
      const out = (await Promise.all(body.map((m) => this.one(auth, m)))).filter((r): r is RpcReply => r !== null);
      return out.length ? out : null;
    }
    return this.one(auth, body);
  }

  private async one(auth: AgentAuth, raw: unknown): Promise<RpcReply | null> {
    const m = raw as Rpc;
    if (!m || typeof m !== "object" || m.jsonrpc !== "2.0" || typeof m.method !== "string") return err(null, -32600, "Invalid request.");
    const id = m.id ?? null;
    const notification = m.id === undefined;
    if (notification) return null; // notifications/initialized, cancelled: nothing to answer
    switch (m.method) {
      case "initialize":
        return ok(id, {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        });
      case "ping":
        return ok(id, {});
      case "tools/list":
        return ok(id, {
          tools: Object.entries(TOOLS).map(([name, t]) => ({
            name,
            title: t.title,
            description: t.description,
            inputSchema: z.toJSONSchema(t.input, { io: "input" }),
            annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
          })).concat(
            // A key without the task right is not even shown the task tools.
            auth.taskProjects.size
              ? Object.entries(TASK_TOOLS).map(([name, t]) => ({
                  name,
                  title: t.title,
                  description: t.description,
                  inputSchema: z.toJSONSchema(t.input, { io: "input" }),
                  annotations: { readOnlyHint: t.readOnly, destructiveHint: false, idempotentHint: t.readOnly, openWorldHint: false },
                }))
              : [],
          ),
        });
      case "tools/call": {
        const name = String(m.params?.name ?? "");
        if (name in TASK_TOOLS && auth.taskProjects.size) return this.taskCall(auth, id, name as McpTaskTool, m.params?.arguments);
        if (!(name in TOOLS)) return err(id, -32602, `Unknown tool: ${name.slice(0, 60)}`);
        const tool = name as McpTool;
        const parsed = TOOLS[tool].input.safeParse(m.params?.arguments ?? {});
        if (!parsed.success) return err(id, -32602, "Invalid arguments.", { fields: [...new Set(parsed.error.issues.map((i) => i.path.join(".")))] });
        const args = parsed.data as Record<string, unknown>;
        const projectId = typeof args.project === "string" && auth.projects.has(args.project) ? args.project : null;
        try {
          const result = await this.call(auth, tool, args);
          await this.log(auth.tokenId, tool, projectId, null);
          return ok(id, { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result });
        } catch (e) {
          const code = e instanceof ToolError ? e.code : e instanceof AppError ? e.code : "INTERNAL";
          await this.log(auth.tokenId, tool, projectId, code);
          if (!(e instanceof ToolError) && !(e instanceof AppError)) throw e;
          return ok(id, { content: [{ type: "text", text: `${code}: ${e.message}` }], isError: true });
        }
      }
      default:
        return err(id, -32601, "Method not found.");
    }
  }

  private async taskCall(auth: AgentAuth, id: string | number | null, tool: McpTaskTool, raw: unknown): Promise<RpcReply> {
    const parsed = TASK_TOOLS[tool].input.safeParse(raw ?? {});
    if (!parsed.success) return err(id, -32602, "Invalid arguments.", { fields: [...new Set(parsed.error.issues.map((i) => i.path.join(".")))] });
    const a = parsed.data as Record<string, any>;
    let projectId: string | null = typeof a.project === "string" && auth.taskProjects.has(a.project) ? a.project : null;
    try {
      const actor: Actor = { kind: "agent", userId: auth.userId, tokenId: auth.tokenId };
      // The task must be given to this key, in a project where the key may work on tasks.
      const mine = async () => {
        const t = await this.tasks.forAgent(auth.tokenId, auth.userId, a.task).catch(() => {
          throw new ToolError("NOT_FOUND", "No such task for this agent. Call list_tasks.");
        });
        if (!auth.taskProjects.has(t.projectId)) throw new ToolError("NOT_FOUND", "No such task for this agent. Call list_tasks.");
        projectId = t.projectId;
        return t;
      };
      let result: Record<string, unknown>;
      switch (tool) {
        case "list_tasks": {
          const all = (await Promise.all([...auth.taskProjects].filter((p) => !a.project || p === a.project).map((p) => this.tasks.list(auth.userId, { project: p })))).flat();
          result = { tasks: all.filter((t) => t.assignee?.id === auth.tokenId && t.status !== "done").map((t) => ({ id: t.id, number: t.number, project: t.project, title: t.title, priority: t.priority, status: t.status })) };
          break;
        }
        case "get_task": {
          const t = await mine();
          const [dto] = await this.tasks.dtos([t]);
          const events = await this.tasks.events(t.id);
          result = {
            task: { id: t.id, number: t.number, project: dto!.project, title: t.title, description: t.description, priority: t.priority, status: t.status },
            area: await this.tasks.area(t),
            allowDelete: t.allowDelete,
            context: await this.tasks.context(t),
            ownerComments: events.filter((e) => e.type === "status" && e.data.to === "rework").map((e) => ({ comment: e.data.comment, at: e.at })),
            git: { baseBranch: t.baseBranch, baseCommit: t.baseCommit, branch: t.branch, headCommit: t.headCommit },
            rules: "Change only files inside `area`. Never the main branch: Atlas writes your changes to the task branch. No secrets in files. Run the tests you can and report them with submit_report.",
          };
          break;
        }
        case "start_task": {
          let t = await mine();
          if (!["created", "rework", "in_progress"].includes(t.status)) throw new ToolError("TASK_TRANSITION", `The task is ${t.status}: nothing to start.`);
          // The branch first: a task is not «in progress» while there is nowhere to put its changes.
          t = await this.git.start(actor, t);
          if (t.status !== "in_progress") t = await this.tasks.move(actor, t, "in_progress");
          result = { status: t.status, branch: t.branch, baseCommit: t.baseCommit, headCommit: t.headCommit };
          break;
        }
        case "propose_changes": {
          const t = await mine();
          const r = await this.git.propose(actor, t, { message: a.message, files: a.files });
          result = { commit: r.commit, files: r.files, branch: t.branch };
          break;
        }
        case "submit_report": {
          const t = await mine();
          const moved = await this.git.report(actor, t, { summary: a.summary, tests: a.tests });
          result = { status: moved.status };
          break;
        }
      }
      await this.log(auth.tokenId, tool, projectId, null);
      return ok(id, { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result });
    } catch (e) {
      const code = e instanceof ToolError ? e.code : e instanceof AppError ? e.code : "INTERNAL";
      await this.log(auth.tokenId, tool, projectId, code);
      if (!(e instanceof ToolError) && !(e instanceof AppError)) throw e;
      return ok(id, { content: [{ type: "text", text: `${code}: ${e.message}` }], isError: true });
    }
  }

  /** A project of the token: anything else is «not found», whether it exists or not. */
  private scoped(auth: AgentAuth, projectId: unknown): string {
    if (typeof projectId !== "string" || !auth.projects.has(projectId)) throw new ToolError("NOT_FOUND", "No such project for this agent. Call list_projects.");
    return projectId;
  }

  private async fileAt(projectId: string, p: string) {
    const clean = p.replace(/^\/+|\/+$/g, "");
    const [f] = await this.db
      .select({ id: sourceFiles.id, path: sourceFiles.path, kind: sourceFiles.kind })
      .from(sourceFiles)
      .innerJoin(sources, eq(sources.id, sourceFiles.sourceId))
      .where(and(eq(sources.projectId, projectId), eq(sourceFiles.path, clean)));
    if (!f) throw new ToolError("NOT_FOUND", "No such file or folder in the imported repository. Use list_files.");
    return f;
  }

  private async archNode(projectId: string, id: string): Promise<ArchNodeDetailDto> {
    const uuid = id.startsWith("atlas:arch/") ? id.slice(11) : id;
    if (!/^[0-9a-f-]{36}$/i.test(uuid)) throw new ToolError("NOT_FOUND", "No such architecture node. Use get_architecture.");
    return this.analysis.node(projectId, uuid);
  }

  private async call(auth: AgentAuth, tool: McpTool, a: Record<string, unknown>): Promise<Record<string, unknown>> {
    const user = auth.userId;
    switch (tool) {
      case "list_projects": {
        const all = await this.projectsSvc.list(user);
        const mine = all.filter((p) => auth.projects.has(p.id));
        const status = new Map<string, string>();
        for (const p of mine) {
          const models = await this.analysis.models(p.id);
          status.set(p.id, models.length ? "analysed" : p.source ? "not_analysed" : "no_repository");
        }
        return {
          projects: mine.map((p) => ({
            id: p.id,
            name: p.name,
            description: p.description,
            repository: p.source ? { fullName: p.source.fullName, branch: p.source.branch, commit: p.source.headSha, files: p.source.fileCount } : null,
            architecture: status.get(p.id),
          })),
        };
      }
      case "get_architecture": {
        const id = this.scoped(auth, a.project);
        const models = await this.analysis.models(id);
        if (!models.length) throw new ToolError("NOT_ANALYSED", "The project's code has not been analysed yet.");
        return {
          repositories: models.map(({ commit, model }) => ({
            commit,
            notes: model.notes,
            nodes: model.nodes.map((n) => ({
              id: archNodeId(n.id),
              parent: n.parent ? archNodeId(n.parent) : null,
              kind: n.kind,
              name: n.name,
              ...(n.path !== undefined ? { path: n.path } : {}),
              confidence: n.confidence,
              files: n.files,
              ...(n.tech?.length ? { tech: n.tech } : {}),
              ...(n.routes ? { routes: n.routes.length } : {}),
              ...(n.tables ? { tables: n.tables.length } : {}),
            })),
            relations: model.edges.filter((e) => !e.rollup).map((e) => ({ from: archNodeId(e.from), to: archNodeId(e.to), kind: e.kind, weight: e.weight, confidence: e.confidence })),
          })),
        };
      }
      case "get_node": {
        const id = this.scoped(auth, a.project);
        const d = await this.archNode(id, String(a.node));
        return {
          node: { ...d.node, id: archNodeId(d.node.id), parent: d.node.parent ? archNodeId(d.node.parent) : null },
          repository: d.repo,
          documents: d.docs.map((x) => ({ path: x.path, title: x.title, reason: x.reason })),
          relations: d.relations.map((r) => ({ ...r, other: { ...r.other, id: archNodeId(r.other.id) } })),
        };
      }
      case "get_dependencies": {
        const id = this.scoped(auth, a.project);
        const d = await this.archNode(id, String(a.node));
        const dir = a.direction as "out" | "in" | "both";
        const direct = d.relations.filter((r) => !r.rollup);
        const list = (direct.length ? direct : d.relations).filter((r) => dir === "both" || r.direction === dir);
        return {
          node: { id: archNodeId(d.node.id), kind: d.node.kind, name: d.node.name },
          uses: list.filter((r) => r.direction === "out").map((r) => ({ id: archNodeId(r.other.id), name: r.other.name, kind: r.other.kind, relation: r.kind, weight: r.weight, confidence: r.confidence })),
          usedBy: list.filter((r) => r.direction === "in").map((r) => ({ id: archNodeId(r.other.id), name: r.other.name, kind: r.other.kind, relation: r.kind, weight: r.weight, confidence: r.confidence })),
        };
      }
      case "list_files": {
        const id = this.scoped(auth, a.project);
        const under = typeof a.path === "string" ? a.path.replace(/^\/+|\/+$/g, "") : "";
        const esc = under.replace(/[\\%_]/g, (c) => `\\${c}`);
        const rows = await this.db
          .select({ path: sourceFiles.path, kind: sourceFiles.kind, size: sourceFiles.size, language: sourceFiles.language })
          .from(sourceFiles)
          .innerJoin(sources, eq(sources.id, sourceFiles.sourceId))
          .where(and(eq(sources.projectId, id), under ? or(eq(sourceFiles.path, under), like(sourceFiles.path, `${esc}/%`)) : undefined))
          .orderBy(asc(sourceFiles.path));
        if (under && !rows.length) throw new ToolError("NOT_FOUND", "No such folder in the imported repository.");
        const base = under ? under.split("/").length : 0;
        const depth = typeof a.depth === "number" ? a.depth : Infinity;
        const shown = rows.filter((r) => r.path !== under && r.path.split("/").length - base <= depth);
        return { path: under, total: shown.length, truncated: shown.length > LIST_MAX, files: shown.slice(0, LIST_MAX).map((r) => ({ path: r.path, kind: r.kind, ...(r.size !== null ? { size: r.size } : {}), ...(r.language ? { language: r.language } : {}) })) };
      }
      case "read_file": {
        const id = this.scoped(auth, a.project);
        const f = await this.fileAt(id, String(a.path));
        const c = await this.projectsSvc.fileContent(user, id, f.id);
        if (c.text === null) return { path: c.path, text: null, reason: c.reason, repository: c.repo };
        const lines = c.text.split("\n");
        if (lines.length && lines[lines.length - 1] === "") lines.pop();
        const from = Math.min(Math.max(1, (a.start_line as number | undefined) ?? 1), Math.max(1, lines.length));
        let to = Math.min(lines.length, (a.end_line as number | undefined) ?? lines.length, from + READ_MAX_LINES - 1);
        let text = lines.slice(from - 1, to).join("\n");
        if (text.length > READ_MAX_CHARS) {
          const cut = text.slice(0, READ_MAX_CHARS);
          to = from + cut.split("\n").length - 2;
          text = lines.slice(from - 1, to).join("\n");
        }
        return { path: c.path, language: c.language, repository: c.repo, totalLines: lines.length, startLine: from, endLine: to, truncated: to < lines.length, text };
      }
      case "get_file_context": {
        const id = this.scoped(auth, a.project);
        const f = await this.fileAt(id, String(a.path));
        const ctx = await this.analysis.fileContext(id, f.id);
        return { path: f.path, kind: f.kind, file: nodeId(f.kind === "dir" ? "dir" : "file", f.id), architecture: ctx.arch, documents: ctx.docs.map((d) => ({ path: d.path, title: d.title, reason: d.reason, about: d.about })) };
      }
      case "search_docs": {
        const id = this.scoped(auth, a.project);
        const r = await this.analysis.docs(id, String(a.query ?? ""));
        return { total: r.total, analysed: r.analysed, documents: r.docs.map((d) => ({ path: d.path, title: d.title, sections: d.headings.map(([text, level, line]) => ({ text, level, line })), about: d.about })) };
      }
    }
  }
}

const ok = (id: string | number | null, result: unknown): RpcReply => ({ jsonrpc: "2.0", id, result });
const err = (id: string | number | null, code: number, message: string, data?: unknown): RpcReply => ({ jsonrpc: "2.0", id, error: { code, message, ...(data ? { data } : {}) } });
