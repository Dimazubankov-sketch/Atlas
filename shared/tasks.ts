import { z } from "zod";

// Stage 7: tasks. A task belongs to a project and points at parts of its map: architecture nodes, files and folders.
// It is given to an agent key (with the right to work on tasks in that project) or done by the owner. People and
// agents are never nodes of the map (docs/DECISIONS.md, 26); a task only refers to nodes.

export const TASK_STATUSES = ["created", "in_progress", "review", "rework", "done"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

/**
 * The life of a task: created → in progress → waiting for review → done, or back for rework (and in progress
 * again). Who may move it is decided by the server: the owner, or the agent the task is given to.
 */
export const TASK_FLOW: Record<TaskStatus, TaskStatus[]> = {
  created: ["in_progress"],
  in_progress: ["review"],
  review: ["rework", "done"],
  rework: ["in_progress", "review"],
  done: [],
};

export const TASK_PATHS_MAX = 50;
export const TASK_NODES_MAX = 30;

const repoPath = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine((p) => !p.startsWith("/") && !p.split("/").some((s) => s === ".." || s === "." || s === ""), "a repository path");
const archNode = z.string().regex(/^atlas:arch\/[0-9a-f-]{36}$/);

export const taskInputSchema = z.object({
  project: z.uuid(),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(20_000).default(""),
  priority: z.enum(TASK_PRIORITIES).default("normal"),
  nodes: z.array(archNode).max(TASK_NODES_MAX).default([]),
  paths: z.array(repoPath).max(TASK_PATHS_MAX).default([]),
  allowDelete: z.boolean().default(false),
  /** An agent key with the right to work on tasks in this project, or null. */
  assignee: z.uuid().nullable().default(null),
});
export type TaskInput = z.infer<typeof taskInputSchema>;
export const taskPatchSchema = taskInputSchema.omit({ project: true }).partial();
export type TaskPatch = z.infer<typeof taskPatchSchema>;
export const taskStatusSchema = z.object({ to: z.enum(TASK_STATUSES), comment: z.string().trim().max(5000).optional() });

export interface TaskRefDto {
  id: string;
  name: string;
  kind: string;
}

export interface TaskDto {
  id: string;
  number: number;
  project: { id: string; name: string };
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  /** Architecture nodes with their names (a node the latest analysis no longer has keeps its id, named "—"). */
  nodes: TaskRefDto[];
  paths: string[];
  allowDelete: boolean;
  assignee: { id: string; name: string; revoked: boolean } | null;
  git: { baseBranch: string | null; baseCommit: string | null; branch: string | null; headCommit: string | null; pr: { number: number; url: string } | null };
  createdAt: string;
  updatedAt: string;
}

export interface TaskEventDto {
  actor: "owner" | "agent" | "atlas";
  /** The agent key's name when an agent acted. */
  agent: string | null;
  type: string;
  data: Record<string, unknown>;
  at: string;
}

/** What Atlas found around a task: its nodes and their dependencies, the files of its area, documents. */
export interface TaskContextDto {
  nodes: { id: string; name: string; kind: string; path: string | null; uses: TaskRefDto[]; usedBy: TaskRefDto[] }[];
  /** Files inside the task's area (its paths and the folders of its nodes), at most a few hundred. */
  files: { id: string; path: string }[];
  filesTotal: number;
  docs: { path: string; title: string; fileNode: string | null }[];
}

export interface TaskDetailDto {
  task: TaskDto;
  events: TaskEventDto[];
  context: TaskContextDto;
  /** Agent keys that may be given this task (they can work on tasks in its project). */
  assignable: { id: string; name: string }[];
}

// ── Git (stage 7): a task's work happens on Atlas's own branch, never on the main one ──

/** Every task branch starts with this; Atlas writes to no other branch. */
export const TASK_BRANCH_PREFIX = "atlas/task-";
export const CHANGE_FILES_MAX = 50;
export const CHANGE_FILE_MAX_BYTES = 400_000;
export const CHANGE_TOTAL_MAX_BYTES = 2_000_000;

export const changeSchema = z.object({
  message: z.string().trim().min(1).max(500),
  files: z
    .array(z.object({ path: repoPath, content: z.string().max(CHANGE_FILE_MAX_BYTES).optional(), delete: z.boolean().optional() }))
    .min(1)
    .max(CHANGE_FILES_MAX),
});
export type ChangeInput = z.infer<typeof changeSchema>;

export const reportSchema = z.object({
  summary: z.string().trim().min(1).max(10_000),
  tests: z.array(z.object({ command: z.string().trim().min(1).max(300), passed: z.boolean(), output: z.string().max(4000).optional() })).max(30).default([]),
});
export type ReportInput = z.infer<typeof reportSchema>;

export interface TaskDiffDto {
  base: string | null;
  head: string | null;
  files: { path: string; status: "added" | "modified" | "deleted"; additions: number; deletions: number; hunks: { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: [" " | "+" | "-", string][] }[] | null; note?: "too_large" | "binary" }[];
}

export interface TaskGitDto {
  /** Checks GitHub ran on the head of the task branch. */
  checks: { name: string; status: string; conclusion: string | null; url: string | null }[];
  pr: { number: number; url: string; state: "open" | "closed"; merged: boolean; mergeable: boolean | null } | null;
  /** The main branch moved since the task began: the pull request may need the branch brought up to date. */
  baseMoved: boolean;
  /** Commits on the task branch that Atlas did not make (someone pushed): no pull request until it is understood. */
  foreign: boolean;
}
