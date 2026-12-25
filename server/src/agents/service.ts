import { AGENT_TOKEN_PREFIX, AGENT_TOKENS_MAX, ErrorCode, type AgentEventDto, type AgentTokenCreate, type AgentTokenCreatedDto, type AgentTokenDto } from "@atlas/shared";
import { createHash, randomBytes } from "node:crypto";
import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { agentEvents, agentTokenProjects, agentTokens, projects } from "../db/schema.js";
import { fail } from "../lib/errors.js";

/** A token an agent presented, once checked: whose it is and which projects it may read. */
export interface AgentAuth {
  tokenId: string;
  userId: string;
  /** Projects of the token that the owner still owns. */
  projects: Set<string>;
  /** Of those, the projects where it may work on tasks given to it (stage 7). */
  taskProjects: Set<string>;
}

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const USED_EVERY_MS = 60_000;

/**
 * Agents (stage 6): tokens for MCP clients. The owner chooses the projects; the token reads only those, only while
 * the owner still owns them, and never writes. Only a hash of the token is stored; it is shown once.
 */
export class AgentService {
  constructor(private readonly db: Db) {}

  private async dto(rows: (typeof agentTokens.$inferSelect)[]): Promise<AgentTokenDto[]> {
    if (!rows.length) return [];
    const scope = await this.db
      .select({ tokenId: agentTokenProjects.tokenId, id: projects.id, name: projects.name, tasks: agentTokenProjects.tasks })
      .from(agentTokenProjects)
      .innerJoin(projects, eq(projects.id, agentTokenProjects.projectId))
      .where(inArray(agentTokenProjects.tokenId, rows.map((r) => r.id)));
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      hint: r.hint,
      createdAt: r.createdAt.toISOString(),
      lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
      revokedAt: r.revokedAt?.toISOString() ?? null,
      projects: scope.filter((s) => s.tokenId === r.id).map((s) => ({ id: s.id, name: s.name, tasks: s.tasks })).sort((a, b) => a.name.localeCompare(b.name)),
    }));
  }

  async list(userId: string): Promise<AgentTokenDto[]> {
    return this.dto(await this.db.select().from(agentTokens).where(eq(agentTokens.userId, userId)).orderBy(desc(agentTokens.createdAt)));
  }

  async create(userId: string, input: AgentTokenCreate): Promise<AgentTokenCreatedDto> {
    const wanted = [...new Set(input.projects)];
    const taskProjects = new Set(input.taskProjects);
    if ([...taskProjects].some((p) => !wanted.includes(p))) throw fail(ErrorCode.Validation, 400, "Task rights only for the key's projects.", { fields: ["taskProjects"] });
    const owned = await this.db.select({ id: projects.id }).from(projects).where(and(eq(projects.ownerId, userId), inArray(projects.id, wanted)));
    // Someone else's project: «not found», like everywhere.
    if (owned.length !== wanted.length) throw fail(ErrorCode.NotFound, 404, "Project not found.");
    const [active] = await this.db.select({ n: count() }).from(agentTokens).where(and(eq(agentTokens.userId, userId), isNull(agentTokens.revokedAt)));
    if ((active?.n ?? 0) >= AGENT_TOKENS_MAX) throw fail(ErrorCode.AgentTokensLimit, 409, "Too many agent tokens.");
    const secret = AGENT_TOKEN_PREFIX + randomBytes(32).toString("base64url");
    const row = await this.db.transaction(async (tx) => {
      const [t] = await tx.insert(agentTokens).values({ userId, name: input.name, tokenHash: hash(secret), hint: secret.slice(-4) }).returning();
      await tx.insert(agentTokenProjects).values(wanted.map((projectId) => ({ tokenId: t!.id, projectId, tasks: taskProjects.has(projectId) })));
      return t!;
    });
    return { token: (await this.dto([row]))[0]!, secret };
  }

  async revoke(userId: string, tokenId: string): Promise<void> {
    const [t] = await this.db.select({ id: agentTokens.id }).from(agentTokens).where(and(eq(agentTokens.id, tokenId), eq(agentTokens.userId, userId)));
    if (!t) throw fail(ErrorCode.NotFound, 404, "Agent token not found.");
    await this.db.update(agentTokens).set({ revokedAt: new Date() }).where(and(eq(agentTokens.id, tokenId), isNull(agentTokens.revokedAt)));
  }

  async events(userId: string, tokenId: string): Promise<AgentEventDto[]> {
    const [t] = await this.db.select({ id: agentTokens.id }).from(agentTokens).where(and(eq(agentTokens.id, tokenId), eq(agentTokens.userId, userId)));
    if (!t) throw fail(ErrorCode.NotFound, 404, "Agent token not found.");
    const rows = await this.db
      .select({ e: agentEvents, name: projects.name })
      .from(agentEvents)
      .leftJoin(projects, eq(projects.id, agentEvents.projectId))
      .where(eq(agentEvents.tokenId, tokenId))
      .orderBy(desc(agentEvents.at))
      .limit(100);
    return rows.map(({ e, name }) => ({ tool: e.tool, project: e.projectId && name ? { id: e.projectId, name } : null, ok: e.ok, error: e.error, at: e.at.toISOString() }));
  }

  /** The token of an MCP request, or null: unknown, revoked, or not a Atlas agent token at all. */
  async authenticate(header: string | undefined): Promise<AgentAuth | null> {
    const m = /^Bearer\s+(\S+)$/i.exec(header ?? "");
    if (!m || !m[1]!.startsWith(AGENT_TOKEN_PREFIX) || m[1]!.length > 120) return null;
    const [t] = await this.db.select().from(agentTokens).where(and(eq(agentTokens.tokenHash, hash(m[1]!)), isNull(agentTokens.revokedAt)));
    if (!t) return null;
    const scope = await this.db
      .select({ id: projects.id, tasks: agentTokenProjects.tasks })
      .from(agentTokenProjects)
      .innerJoin(projects, eq(projects.id, agentTokenProjects.projectId))
      .where(and(eq(agentTokenProjects.tokenId, t.id), eq(projects.ownerId, t.userId)));
    if (!t.lastUsedAt || Date.now() - t.lastUsedAt.getTime() > USED_EVERY_MS) await this.db.update(agentTokens).set({ lastUsedAt: new Date() }).where(eq(agentTokens.id, t.id));
    return { tokenId: t.id, userId: t.userId, projects: new Set(scope.map((s) => s.id)), taskProjects: new Set(scope.filter((s) => s.tasks).map((s) => s.id)) };
  }

  /** One line of the log: the tool, the project, the outcome. Never the arguments or the answer. */
  async log(tokenId: string, tool: string, projectId: string | null, error: string | null) {
    await this.db.insert(agentEvents).values({ tokenId, tool: tool.slice(0, 60), projectId, ok: !error, error });
  }
}
