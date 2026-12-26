import { z } from "zod";
import type { ArchStatusDto } from "./architecture";

// The project map (stage 3). Two separate things travel here and are stored apart:
//   1. the LOGICAL model: what exists in the project and how it is related (nodes, edges). It comes only from
//      real data (the project, its repositories, the imported tree) and is never changed by looking at the map;
//   2. the VIEW: how one person arranged and coloured the map (positions, colours, sizes, labels, animation
//      settings). Changing the view never changes the model, and the model never depends on the view.

/**
 * What a node is. Stage 3 fills only project, source, dir, file and submodule from real data; "group" is a display
 * group the map makes itself (the rest of a very large folder). The others are the vocabulary the engine already
 * draws for the next stages (code analysis, Atlas Infrastructure: docs/INFRASTRUCTURE.md); the server does not
 * emit them yet and nothing invents them. There is no kind for a person or an agent: the map shows what a project
 * is made of, not who works on it (docs/DECISIONS.md, 26).
 */
export const MAP_NODE_KINDS = [
  "project",
  "source",
  "dir",
  "file",
  "submodule",
  "group",
  "app",
  "service",
  "package",
  "module",
  "database",
  "api",
  "server",
  "environment",
  "deployment",
  "doc",
] as const;
export type MapNodeKind = (typeof MAP_NODE_KINDS)[number];

/**
 * How two nodes are related. "contains" is the only one stage 3 has real data for. The others are many-to-many on
 * purpose: one app may run on several servers, one server may run several apps, one project may hold several
 * repositories.
 */
export const MAP_EDGE_KINDS = ["contains", "runs_on", "calls_api", "uses_database", "network", "depends_on"] as const;
export type MapEdgeKind = (typeof MAP_EDGE_KINDS)[number];

export type MapNodeState = "ok" | "busy" | "warn" | "error" | "unknown";

/**
 * What a node may say about itself besides its name. A closed list on purpose: a map node never carries secrets
 * (keys, tokens, passwords, addresses with credentials). Infrastructure nodes will hold a reference to a secret
 * kept elsewhere, never its value (docs/INFRASTRUCTURE.md, rule 3).
 */
export interface MapNodeMeta {
  description?: string;
  state?: MapNodeState;
  /** Files: bytes and language. */
  size?: number;
  language?: string;
  /** Servers (later): vps · cloud · dedicated · physical; who rents it out; where. */
  serverType?: "vps" | "cloud" | "dedicated" | "physical";
  provider?: string;
  region?: string;
  /** Deployments and servers (later): development · preview · production or the project's own. */
  environment?: string;
  /** Architecture nodes (stage 4): a conclusion of a rule, not a fact read from the code. */
  inferred?: boolean;
  /** Architecture nodes: the folder or file of the repository the node stands for, and code files inside. */
  path?: string;
  files?: number;
}

/** One repository of the project as the map needs it (to build Git locations and «Открыть» links). */
export interface MapSourceDto {
  /** Node id of the source: atlas:source/<uuid>. */
  node: string;
  fullName: string;
  htmlUrl: string;
  branch: string;
  commit: string | null;
  status: "pending" | "importing" | "ready" | "failed";
  /** The stored tree is only a part of the repository (very large one). */
  truncated: boolean;
}

/**
 * A node on the wire: [id, parent, kind, label, meta]. `parent` is the index of the containing node in the same
 * list (-1: none), so the tree needs no separate edge list and file paths never have to be repeated: the path of a
 * file is the labels from its source down. Parents always come before their children.
 */
export type MapNodeTuple = [id: string, parent: number, kind: MapNodeKind, label: string, meta?: MapNodeMeta];

/** What a relation says besides its kind: how many places in the code show it, and whether a rule concluded it. */
export interface MapEdgeMeta {
  w?: number;
  inferred?: boolean;
  /** The sum of the relations between the parts of two components. */
  rollup?: boolean;
}

/** A relation that is not containment: [from, to, kind, meta] by node index. */
export type MapEdgeTuple = [from: number, to: number, kind: Exclude<MapEdgeKind, "contains">, meta?: MapEdgeMeta];

/** Which model of the project a map shows: its files, or the architecture code analysis found (stage 4). */
export const MAP_LAYERS = ["files", "architecture"] as const;
export type MapLayer = (typeof MAP_LAYERS)[number];

export interface MapDto {
  /** Absent: files (responses made before stage 4). */
  layer?: MapLayer;
  /** The architecture layer: the state of the analysis of each repository. */
  analysis?: ArchStatusDto[];
  project: { id: string; name: string };
  sources: MapSourceDto[];
  nodes: MapNodeTuple[];
  edges: MapEdgeTuple[];
}

// ── the view ──

export const MAP_COLORS = ["violet", "lavender", "plum", "indigo", "blue", "teal", "green", "amber", "rose", "graphite"] as const;
export type MapColor = (typeof MAP_COLORS)[number];

/** How far a person may scale one node. It changes what is drawn, never what the node is or who may see it. */
export const MAP_NODE_SIZE = { min: 0.6, max: 1.6 } as const;

const finite = z.number().refine(Number.isFinite);
/** Node ids of the map: atlas:<kind>/<uuid>, and display groups atlas:group/<uuid>/<n>. */
export const mapNodeId = z.string().regex(/^atlas:(project|source|file|arch)\/[0-9a-f-]{36}$|^atlas:group\/[0-9a-f-]{36}\/\d{1,5}$/);

const shift3 = z.tuple(Array.from({length:3},()=>finite.min(-1).max(1)) as [typeof finite,typeof finite,typeof finite]).nullable();
export const mapNodeViewSchema = z
  .object({
    /**
     * Where the person put the node: the offset from the rest position of its parent, in units of the parent's
     * radius (the project node: from the map's origin, in its own radius). Relative, so a moved folder takes its
     * contents along and a re-import that changes sizes does not scatter the arrangement.
     */
    network: shift3, galaxy: shift3, brain: shift3, dna: shift3,
    x: finite.min(-1e4).max(1e4).nullable(),
    y: finite.min(-1e4).max(1e4).nullable(),
    color: z.enum(MAP_COLORS).nullable(),
    size: finite.min(MAP_NODE_SIZE.min).max(MAP_NODE_SIZE.max).nullable(),
    /** false: the name under the node is hidden; null: as the map decides. */
    label: z.boolean().nullable(),
  })
  .partial();
export type MapNodeViewPatch = z.infer<typeof mapNodeViewSchema>;
export interface MapNodeViewDto {
  network?: [number,number,number]; galaxy?: [number,number,number]; brain?: [number,number,number]; dna?: [number,number,number];
  x?: number;
  y?: number;
  color?: MapColor;
  size?: number;
  label?: boolean;
}

export const mapSettingsSchema = z
  .object({
    /** The idle "breathing" of the map and animated transitions. */
    animations: z.boolean(),
    /** 0…1: how far nodes drift when nothing happens. */
    intensity: finite.min(0).max(1),
    /** 0.5…2: how fast they drift. */
    speed: finite.min(0.5).max(2),
    /** Simplified drawing: flat nodes, fewer labels, no idle motion (weak devices). */
    simplified: z.boolean(),
    /** Names under nodes. */
    labels: z.boolean(),
    /** Where the person left the map: world centre and zoom. */
    camera: z.object({ x: finite, y: finite, k: finite.positive() }).nullable(),
    /** The same for the architecture layer: the two layers are different pictures. */
    cameraArch: z.object({ x: finite, y: finite, k: finite.positive() }).nullable(),
    /** The layer the person looked at last. */
    layer: z.enum(MAP_LAYERS),
  })
  .partial();
export type MapSettings = z.infer<typeof mapSettingsSchema>;

export const MAP_DEFAULTS = { animations: true, intensity: 0.5, speed: 1, simplified: false, labels: true } as const;

export interface MapViewDto {
  settings: MapSettings;
  nodes: Record<string, MapNodeViewDto>;
}

/** At most this many node changes in one request, and this many arranged nodes kept per person and project. */
export const MAP_VIEW_LIMITS = { patch: 500, stored: 20_000 } as const;

export const mapViewPatchSchema = z.object({
  settings: mapSettingsSchema.optional(),
  /** null removes everything the person set for that node. */
  nodes: z
    .record(mapNodeId, mapNodeViewSchema.nullable())
    .refine((r) => Object.keys(r).length <= MAP_VIEW_LIMITS.patch)
    .optional(),
  /** «Вернуть исходное расположение»: forget every position (colours, sizes and labels stay). */
  resetPositions: z.boolean().optional(),
});
export type MapViewPatch = z.infer<typeof mapViewPatchSchema>;
