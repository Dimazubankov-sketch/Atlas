import { z } from "zod";

// Projects, GitHub sources and the imported file tree (stage 2).

export const projectVisibility = z.enum(["private", "public"]);
export type ProjectVisibility = z.infer<typeof projectVisibility>;

export const projectInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).default(""),
  visibility: projectVisibility.default("private"),
});
export const deleteProjectSchema = z.object({ confirmName: z.string() });
export const linkSourceSchema = z.object({
  repoId: z.number().int().positive(),
  branch: z.string().trim().min(1).max(255).optional(),
});

export type ProjectInput = z.input<typeof projectInputSchema>;

export type SourceStatus = "pending" | "importing" | "ready" | "failed";

/**
 * Where a project's code is physically stored. Today only "github": an external repository that AtlasHub
 * reads through the GitHub integration and of which it keeps the structure and metadata, not the code.
 * Reserved for later: "atlashub", a Git repository hosted by AtlasHub itself (not implemented; see DECISIONS.md 17).
 */
export type StorageKind = "github";

/** One external repository connected to a project, and the state of its last import. */
export interface SourceDto {
  id: string;
  kind: StorageKind;
  repoId: number;
  fullName: string;
  htmlUrl: string;
  description: string;
  private: boolean;
  defaultBranch: string;
  branch: string;
  /** Commit the stored tree was read from. */
  headSha: string | null;
  /** Bytes per language, as GitHub counts them. */
  languages: Record<string, number>;
  topics: string[];
  license: string | null;
  pushedAt: string | null;
  sizeKb: number;
  status: SourceStatus;
  /** ErrorCode of the last failed import, if any. */
  error: string | null;
  fileCount: number;
  dirCount: number;
  /** GitHub returned only part of the tree (very large repository). */
  truncated: boolean;
  lastSyncedAt: string | null;
  updatedAt: string;
}

export interface ProjectDto {
  id: string;
  name: string;
  description: string;
  visibility: ProjectVisibility;
  createdAt: string;
  updatedAt: string;
  source: SourceDto | null;
}

/** A file or folder of the imported tree. Paths use "/" and never start with it. */
export interface FileEntryDto {
  /** Stable while the path exists: survives re-imports, so map nodes can point at it. */
  id: string;
  path: string;
  kind: "file" | "dir" | "submodule";
  size: number | null;
  language: string | null;
}

/**
 * The contents of one file of the imported commit (stage 5), read from GitHub when asked and never stored by Atlas.
 * `text` is null when there is nothing to show as text: `reason` says why.
 */
export interface FileContentDto {
  id: string;
  path: string;
  size: number | null;
  language: string | null;
  /** Where it was read: the repository, its branch and the imported commit. */
  repo: { fullName: string; htmlUrl: string; branch: string; commit: string | null };
  text: string | null;
  reason?: "too_large" | "binary" | "not_a_file";
}

/** Files larger than this are not shown in Atlas (GitHub shows them). */
export const FILE_VIEW_MAX_BYTES = 1_000_000;

export interface GithubAccountDto {
  login: string;
  avatarUrl: string | null;
  /** "reauth": GitHub no longer accepts the stored authorisation, the user must connect again. */
  status: "active" | "reauth";
  connectedAt: string;
}

export interface GithubStatusDto {
  /** The server has GitHub App credentials. */
  configured: boolean;
  /** The server talks to a local stand-in, not github.com: everything shown is test data. */
  testMode: boolean;
  account: GithubAccountDto | null;
  /** Where the user installs the app or changes which repositories it may read. */
  installUrl: string | null;
}

export interface GithubInstallationDto {
  id: number;
  account: string;
  /** Link to the installation's settings on GitHub. */
  settingsUrl: string;
}

export interface GithubRepoDto {
  id: number;
  fullName: string;
  description: string;
  private: boolean;
  defaultBranch: string;
  pushedAt: string | null;
  installationId: number;
}

// Stable identifiers for the future map. A node id names the Atlas object, not a row position, so a map, a link
// or an agent can refer to it across re-imports: atlas:project/<uuid>, atlas:source/<uuid>, atlas:file/<uuid>.
export type NodeKind = "project" | "source" | "dir" | "file";
export const nodeId = (kind: NodeKind, id: string) => `atlas:${kind === "dir" ? "file" : kind}/${id}`;

export interface GraphNodeDto {
  id: string;
  kind: NodeKind;
  label: string;
  /** For files and folders: where it lives. */
  ref?: { repo: string; branch: string; commit: string | null; path: string };
}
export interface GraphEdgeDto {
  from: string;
  to: string;
  kind: "contains";
}
export interface ProjectGraphDto {
  nodes: GraphNodeDto[];
  edges: GraphEdgeDto[];
}

// File language by extension (or exact name). Only for display; GitHub's own per-repository totals are in SourceDto.
const BY_EXT: Record<string, string> = {
  ts: "TypeScript", tsx: "TypeScript", mts: "TypeScript", cts: "TypeScript",
  js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript", cjs: "JavaScript",
  json: "JSON", md: "Markdown", mdx: "Markdown", css: "CSS", scss: "SCSS", html: "HTML", svg: "SVG",
  sql: "SQL", sh: "Shell", bash: "Shell", py: "Python", go: "Go", rs: "Rust", rb: "Ruby", java: "Java",
  kt: "Kotlin", swift: "Swift", c: "C", h: "C", cpp: "C++", cs: "C#", php: "PHP", vue: "Vue", svelte: "Svelte",
  yml: "YAML", yaml: "YAML", toml: "TOML", xml: "XML", graphql: "GraphQL", proto: "Protocol Buffers",
};
const BY_NAME: Record<string, string> = { dockerfile: "Dockerfile", makefile: "Makefile", caddyfile: "Caddyfile" };

export function fileLanguage(path: string): string | null {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (BY_NAME[name]) return BY_NAME[name];
  const dot = name.lastIndexOf(".");
  return dot > 0 ? (BY_EXT[name.slice(dot + 1)] ?? null) : null;
}
