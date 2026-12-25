import {
  ErrorCode,
  MAP_VIEW_LIMITS,
  nodeId,
  type MapDto,
  type MapEdgeTuple,
  type MapLayer,
  type MapNodeMeta,
  type MapNodeTuple,
  type MapNodeViewDto,
  type MapSettings,
  type MapViewDto,
  type MapViewPatch,
} from "@atlas/shared";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "./db/client.js";
import { mapNodeViews, mapViews, sourceFiles, sources } from "./db/schema.js";
import { fail } from "./lib/errors.js";
import type { ProjectService } from "./projects.js";
import type { AnalysisService } from "./analysis/service.js";

const STATE = { ready: "ok", importing: "busy", failed: "error", pending: "unknown" } as const;
const UUID = /[0-9a-f-]{36}/;

/**
 * The project map (stage 3): the logical model built from what Atlas really holds (the project, every repository
 * connected to it, the imported tree), and one person's view of it (positions, colours, sizes, settings), kept
 * apart. Access is the project's own: someone else's project is "not found" here too.
 */
export class MapService {
  constructor(
    private readonly db: Db,
    private readonly projects: ProjectService,
    private readonly analysis: AnalysisService,
  ) {}

  async get(userId: string, projectId: string, layer: MapLayer = "files"): Promise<{ map: MapDto; view: MapViewDto }> {
    const p = await this.projects.own(userId, projectId);
    if (layer === "architecture") return this.architecture(userId, p);
    // Every repository of the project, not only the first: the table already allows several.
    const srcs = await this.db.query.sources.findMany({ where: eq(sources.projectId, p.id), orderBy: asc(sources.createdAt) });
    const nodes: MapNodeTuple[] = [[nodeId("project", p.id), -1, "project", p.name, p.description ? { description: p.description } : undefined]];
    for (const s of srcs) {
      const meta: MapNodeMeta = { state: STATE[s.status] };
      if (s.description) meta.description = s.description;
      const sourceIndex = nodes.push([nodeId("source", s.id), 0, "source", s.fullName, meta]) - 1;
      const files = await this.db
        .select({ id: sourceFiles.id, path: sourceFiles.path, kind: sourceFiles.kind, size: sourceFiles.size, language: sourceFiles.language })
        .from(sourceFiles)
        .where(eq(sourceFiles.sourceId, s.id))
        // Byte order: a folder always sorts before what it contains, so a parent's index is known when its child comes.
        .orderBy(sql`${sourceFiles.path} collate "C"`);
      const byPath = new Map<string, number>();
      for (const f of files) {
        const slash = f.path.lastIndexOf("/");
        const parent = slash > 0 ? (byPath.get(f.path.slice(0, slash)) ?? sourceIndex) : sourceIndex;
        const fileMeta: MapNodeMeta | undefined = f.kind === "file" ? { ...(f.size !== null ? { size: f.size } : {}), ...(f.language ? { language: f.language } : {}) } : undefined;
        const index = nodes.push([nodeId(f.kind === "dir" ? "dir" : "file", f.id), parent, f.kind, f.path.slice(slash + 1), fileMeta && Object.keys(fileMeta).length ? fileMeta : undefined]) - 1;
        if (f.kind === "dir") byPath.set(f.path, index);
      }
    }
    const map: MapDto = {
      layer: "files",
      project: { id: p.id, name: p.name },
      sources: srcs.map((s) => ({ node: nodeId("source", s.id), fullName: s.fullName, htmlUrl: s.htmlUrl, branch: s.branch, commit: s.headSha, status: s.status, truncated: s.truncated })),
      nodes,
      edges: [],
    };
    // Alive: every node of this layer, and the architecture nodes (their display groups are stored under the same ids).
    const alive = new Set(nodes.map((n) => n[0].slice(n[0].indexOf("/") + 1)));
    for (const id of await this.analysis.nodeIds(srcs.map((s) => s.id))) alive.add(id);
    return { map, view: await this.view(userId, p.id, alive) };
  }

  /**
   * The architecture layer (stage 4): the project, its repositories, and under each one what code analysis found
   * in it: components, their modules and API groups, databases, and the relations between them. Only what the
   * stored analysis holds; a repository that was not analysed yet shows as a repository alone.
   */
  private async architecture(userId: string, p: { id: string; name: string; description: string }): Promise<{ map: MapDto; view: MapViewDto }> {
    const srcs = await this.db.query.sources.findMany({ where: eq(sources.projectId, p.id), orderBy: asc(sources.createdAt) });
    const states = await this.analysis.status(srcs);
    const nodes: MapNodeTuple[] = [[nodeId("project", p.id), -1, "project", p.name, p.description ? { description: p.description } : undefined]];
    const edges: MapEdgeTuple[] = [];
    const alive = new Set<string>([p.id]);
    srcs.forEach((s, n) => {
      const meta: MapNodeMeta = { state: STATE[s.status] };
      if (s.description) meta.description = s.description;
      const sourceIndex = nodes.push([nodeId("source", s.id), 0, "source", s.fullName, meta]) - 1;
      alive.add(s.id);
      const model = states[n]!.model;
      if (!model) return;
      const at = new Map<string, number>();
      // The model lists parents before children.
      for (const a of model.nodes) {
        const m: MapNodeMeta = { description: a.why, files: a.files };
        if (a.path) m.path = a.path;
        if (a.confidence === "inferred") m.inferred = true;
        at.set(a.id, nodes.push([`atlas:arch/${a.id}`, a.parent ? (at.get(a.parent) ?? sourceIndex) : sourceIndex, a.kind, a.name, m]) - 1);
        alive.add(a.id);
      }
      for (const e of model.edges) {
        const from = at.get(e.from), to = at.get(e.to);
        if (from === undefined || to === undefined) continue;
        edges.push([from, to, e.kind, { w: e.weight, ...(e.confidence === "inferred" ? { inferred: true } : {}), ...(e.rollup ? { rollup: true } : {}) }]);
      }
    });
    const map: MapDto = {
      layer: "architecture",
      analysis: states.map((x) => x.dto),
      project: { id: p.id, name: p.name },
      sources: srcs.map((s) => ({ node: nodeId("source", s.id), fullName: s.fullName, htmlUrl: s.htmlUrl, branch: s.branch, commit: s.headSha, status: s.status, truncated: s.truncated })),
      nodes,
      edges,
    };
    // Nothing a person arranged is dropped here: the two layers share one stored view, and this one cannot tell
    // which file nodes still exist.
    return { map, view: await this.view(userId, p.id) };
  }

  /** The person's view. What was set for nodes that no longer exist (deleted files) is dropped here. */
  private async view(userId: string, projectId: string, alive?: Set<string>): Promise<MapViewDto> {
    const mine = and(eq(mapNodeViews.projectId, projectId), eq(mapNodeViews.userId, userId));
    const [row] = await this.db.select().from(mapViews).where(and(eq(mapViews.projectId, projectId), eq(mapViews.userId, userId)));
    const rows = await this.db.select().from(mapNodeViews).where(mine);
    const nodes: Record<string, MapNodeViewDto> = {};
    const gone: string[] = [];
    for (const r of rows) {
      // Architecture nodes are another layer of the same stored view: the file layer does not judge them.
      if (alive && !r.nodeId.startsWith("atlas:arch/") && !alive.has(UUID.exec(r.nodeId)?.[0] ?? "")) {
        gone.push(r.nodeId);
        continue;
      }
      nodes[r.nodeId] = {
        ...(r.x !== null && r.y !== null ? { x: r.x, y: r.y } : {}),
        ...(r.color ? { color: r.color } : {}),
        ...(r.size !== null ? { size: r.size } : {}),
        ...(r.label !== null ? { label: r.label } : {}),
      };
    }
    if (gone.length) await this.db.delete(mapNodeViews).where(and(mine, inArray(mapNodeViews.nodeId, gone)));
    return { settings: row?.settings ?? {}, nodes };
  }

  /** Saves what the person changed. Only the view: the project, its repositories and files are never touched. */
  async save(userId: string, projectId: string, patch: MapViewPatch): Promise<MapViewDto> {
    const p = await this.projects.own(userId, projectId);
    const mine = and(eq(mapNodeViews.projectId, p.id), eq(mapNodeViews.userId, userId));
    const entries = Object.entries(patch.nodes ?? {});
    await this.belong(p.id, entries.map(([id]) => id));

    await this.db.transaction(async (tx) => {
      if (patch.settings) {
        const [row] = await tx.select().from(mapViews).where(and(eq(mapViews.projectId, p.id), eq(mapViews.userId, userId)));
        const settings: MapSettings = { ...row?.settings, ...patch.settings };
        if (settings.camera === null) delete settings.camera;
        await tx
          .insert(mapViews)
          .values({ projectId: p.id, userId, settings })
          .onConflictDoUpdate({ target: [mapViews.projectId, mapViews.userId], set: { settings, updatedAt: new Date() } });
      }
      if (patch.resetPositions) await tx.update(mapNodeViews).set({ x: null, y: null, updatedAt: new Date() }).where(mine);
      for (const [id, v] of entries) {
        if (v === null) {
          await tx.delete(mapNodeViews).where(and(mine, eq(mapNodeViews.nodeId, id)));
          continue;
        }
        // A position is both coordinates or none.
        const set = {
          ...(v.x !== undefined || v.y !== undefined ? { x: v.x ?? null, y: v.x === null || v.x === undefined ? null : (v.y ?? null) } : {}),
          ...(v.color !== undefined ? { color: v.color } : {}),
          ...(v.size !== undefined ? { size: v.size } : {}),
          ...(v.label !== undefined ? { label: v.label } : {}),
        };
        if (!Object.keys(set).length) continue;
        await tx
          .insert(mapNodeViews)
          .values({ projectId: p.id, userId, nodeId: id, ...set })
          .onConflictDoUpdate({ target: [mapNodeViews.projectId, mapNodeViews.userId, mapNodeViews.nodeId], set: { ...set, updatedAt: new Date() } });
      }
      // A node with nothing set is not kept.
      await tx.delete(mapNodeViews).where(and(mine, isNull(mapNodeViews.x), isNull(mapNodeViews.color), isNull(mapNodeViews.size), isNull(mapNodeViews.label)));
      const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(mapNodeViews).where(mine);
      if ((n?.n ?? 0) > MAP_VIEW_LIMITS.stored) throw fail(ErrorCode.Validation, 400, "Too many arranged nodes.");
    });
    return this.view(userId, p.id);
  }

  /** Every node id in a change must be a node of this project (the project, its repositories, their files and folders). */
  private async belong(projectId: string, ids: string[]) {
    if (!ids.length) return;
    const bad = () => fail(ErrorCode.Validation, 400, "Unknown map node.");
    const srcs = await this.db.select({ id: sources.id }).from(sources).where(eq(sources.projectId, projectId));
    const sourceIds = new Set(srcs.map((s) => s.id));
    const fileIds = new Set<string>();
    const archIds = new Set<string>();
    for (const id of ids) {
      const uuid = UUID.exec(id)?.[0] ?? "";
      if (id.startsWith("atlas:project/")) {
        if (uuid !== projectId) throw bad();
      } else if (id.startsWith("atlas:source/")) {
        if (!sourceIds.has(uuid)) throw bad();
      } else if (id.startsWith("atlas:arch/")) archIds.add(uuid);
      else if (!sourceIds.has(uuid)) fileIds.add(uuid); // a file, a folder, or the owner of a display group
    }
    // A display group belongs to a folder or to an architecture node: its owner is looked for in both.
    if (archIds.size || fileIds.size) {
      const arch = await this.analysis.nodeIds([...sourceIds]);
      for (const id of archIds) if (!arch.has(id)) throw bad();
      for (const id of [...fileIds]) if (arch.has(id)) fileIds.delete(id);
    }
    if (!fileIds.size) return;
    if (!sourceIds.size) throw bad();
    const found = await this.db
      .select({ id: sourceFiles.id })
      .from(sourceFiles)
      .where(and(inArray(sourceFiles.id, [...fileIds]), inArray(sourceFiles.sourceId, [...sourceIds])));
    if (found.length !== fileIds.size) throw bad();
  }
}
