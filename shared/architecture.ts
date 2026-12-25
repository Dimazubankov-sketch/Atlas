// Architecture of a repository as code analysis found it (stage 4). Everything here is derived from the files of
// one commit; nothing is typed in by hand and nothing is guessed without saying so.
//
// Two rules hold for every node and every relation:
//   1. it says where it comes from (`origin`) and carries places in the code that show it (`evidence`);
//   2. it says how sure it is: "confirmed" is a fact read from the code (a manifest, an import that resolves to a
//      file, a route and a call with the same address); "inferred" is a conclusion of a rule (what kind of
//      component a package is, a call matched to a route only by the end of its address).

/** Bumped when the analysis changes what it reads or concludes: stored results of an older version are redone. */
export const ARCH_VERSION = 3;

export const ARCH_NODE_KINDS = ["app", "service", "package", "module", "api", "database"] as const;
export type ArchNodeKind = (typeof ARCH_NODE_KINDS)[number];
export type ArchEdgeKind = "depends_on" | "calls_api" | "uses_database";
export type ArchConfidence = "confirmed" | "inferred";
/** What was read to conclude it. */
export type ArchOrigin = "manifest" | "structure" | "imports" | "routes" | "schema" | "compose";

/** A place in the repository that shows a fact: a file and, where it helps, a line. Never file contents. */
export interface ArchEvidence {
  path: string;
  line?: number;
  /** What is there, in a few words: an import specifier, "GET /api/x". */
  note?: string;
}

export interface ArchNode {
  /** Stable across analyses of the same repository: derived from the repository and the node's key. */
  id: string;
  parent: string | null;
  kind: ArchNodeKind;
  name: string;
  /** Folder (or file) of the repository this node stands for; absent for nodes that are not a place (a database). */
  path?: string;
  confidence: ArchConfidence;
  origin: ArchOrigin;
  /** One sentence for a person: why this node exists and why it is of this kind. */
  why: string;
  /** Code files analysed inside. */
  files: number;
  evidence: ArchEvidence[];
  /** Technologies named by the manifest (frameworks, drivers). */
  tech?: string[];
  /** For an API group: its routes. */
  routes?: { method: string; path: string; file: string; line: number }[];
  /** For a database: tables found in the schema or migrations. */
  tables?: string[];
}

export interface ArchEdge {
  from: string;
  to: string;
  kind: ArchEdgeKind;
  /** How many places in the code show it (imports, calls). */
  weight: number;
  confidence: ArchConfidence;
  origin: ArchOrigin;
  evidence: ArchEvidence[];
  /** The sum of relations between the parts of two components, shown while the parts themselves are not. */
  rollup?: boolean;
}

export interface ArchStats {
  /** Files in the tree / code and manifest files read / left out by the limits. */
  files: number;
  analysed: number;
  skipped: number;
  imports: number;
  /** Relative or aliased imports that led to no file of the tree. */
  unresolved: number;
  routes: number;
  calls: number;
  matchedCalls: number;
  tables: number;
  /** Contents fetched this time; the rest came from the previous analysis (unchanged files). */
  fetched: number;
  reused: number;
  ms: number;
}

/**
 * A document of the repository (stage 5): Markdown, with what it is about. A document is about a node when it lies
 * in the node's folder, or points at the node's folder or files (a link, a path written as code).
 */
export interface ArchDoc {
  path: string;
  title: string;
  /** Sections: [text, level, line]. */
  headings: [string, number, number][];
  about: { node: string; reason: "inside" | "links" }[];
  /** Files and folders of the repository the document links to (resolved paths; since version 3). */
  links?: string[];
}

export interface ArchModel {
  version: number;
  nodes: ArchNode[];
  edges: ArchEdge[];
  /** Absent in models made before stage 5. */
  docs?: ArchDoc[];
  stats: ArchStats;
  /** What the analysis could not do, in plain words (limits reached, languages it does not read). */
  notes: string[];
}

export type ArchStatus = "none" | "running" | "ready" | "failed";

/** The state of the analysis of one repository, as the map and the project page show it. */
export interface ArchStatusDto {
  /** Node id of the repository: atlas:source/<uuid>. */
  source: string;
  status: ArchStatus;
  /** The commit the stored architecture was built from, and whether it is the imported one. */
  commit: string | null;
  current: boolean;
  analyzedAt: string | null;
  error: string | null;
  stats: ArchStats | null;
  notes: string[];
  counts: Partial<Record<ArchNodeKind, number>>;
}

/** One architecture node with everything known about it (the panel of the map). */
export interface ArchNodeDetailDto {
  node: ArchNode;
  /** Its repository and commit, to build links to the code. */
  repo: { fullName: string; htmlUrl: string; branch: string; commit: string | null };
  /** The same place on the map of files (atlas:file/<uuid>), when the node is a folder or a file. */
  fileNode: string | null;
  /** Documents about this node, nearest first. */
  docs: { path: string; title: string; reason: "inside" | "links"; fileNode: string | null }[];
  relations: { direction: "out" | "in"; kind: ArchEdgeKind; other: { id: string; name: string; kind: ArchNodeKind }; weight: number; confidence: ArchConfidence; origin: ArchOrigin; evidence: ArchEvidence[]; rollup: boolean }[];
}

export const archNodeId = (uuid: string) => `atlas:arch/${uuid}`;

/** A part of the architecture named in a list: enough to show it and to open it on the map. */
export interface ArchRefDto {
  /** atlas:arch/<uuid> */
  id: string;
  name: string;
  kind: ArchNodeKind;
}

/** A document of the project's repositories, found by a search or near a place of the code. */
export interface DocHitDto {
  path: string;
  title: string;
  /** Its file on the map of files (atlas:file/<uuid>) and so in the code view; null when not in the imported tree. */
  fileNode: string | null;
  /** Sections matching the search (all words), or none: [text, level, line]. */
  headings: [string, number, number][];
  /** How it relates to the place asked about: lies in its folder, or links to it. */
  reason?: "inside" | "links";
  /** The parts of the architecture it is about. */
  about: ArchRefDto[];
}

/** GET /api/projects/:id/docs?q= : the documents of the project, or those matching the words. */
export interface DocsDto {
  docs: DocHitDto[];
  /** All matches, of which `docs` shows the first ones. */
  total: number;
  /** False while no repository of the project has been analysed: there is nothing to search yet. */
  analysed: boolean;
}

/** GET /api/projects/:id/files/:file/context : where a file or folder stands in the architecture and its documents. */
export interface FileContextDto {
  /** The deepest part of the architecture that holds it. */
  arch: ArchRefDto | null;
  docs: DocHitDto[];
}

export const DOCS_SEARCH_MAX = 50;
