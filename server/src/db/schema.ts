import type { ArchModel, MapColor, MapSettings } from "@atlas/shared";
import type { FileFacts } from "../analysis/extract.js";
import { bigint, boolean, doublePrecision, index, integer, jsonb, pgTable, primaryKey, real, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  username: text("username").notNull().unique(), // stored lowercase
  displayName: text("display_name").notNull(),
  bio: text("bio").notNull().default(""),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const securityEvents = pgTable(
  "security_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    type: text("type").notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("security_events_user_idx").on(t.userId, t.createdAt)],
);

// ── Stage 2: projects, GitHub, imported trees ────────────────────────────────────────────────────────────────

/** A Atlas user's GitHub authorisation. Tokens are AES-256-GCM ciphertexts (lib/secretbox.ts), never plaintext. */
export const githubAccounts = pgTable("github_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  githubUserId: bigint("github_user_id", { mode: "number" }).notNull().unique(),
  login: text("login").notNull(),
  avatarUrl: text("avatar_url"),
  accessToken: text("access_token").notNull(),
  accessExpiresAt: ts("access_expires_at"),
  refreshToken: text("refresh_token"),
  refreshExpiresAt: ts("refresh_expires_at"),
  status: text("status", { enum: ["active", "reauth"] }).notNull().default("active"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    visibility: text("visibility", { enum: ["private", "public"] }).notNull().default("private"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("projects_owner_idx").on(t.ownerId, t.updatedAt)],
);

/** Where a project's code comes from. One per project in the interface; the table allows more. */
export const sources = pgTable(
  "sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["github"] }).notNull().default("github"),
    // GitHub's numeric id survives renames and transfers; the name is refreshed on every import.
    repoId: bigint("repo_id", { mode: "number" }).notNull(),
    fullName: text("full_name").notNull(),
    htmlUrl: text("html_url").notNull(),
    description: text("description").notNull().default(""),
    private: boolean("private").notNull(),
    defaultBranch: text("default_branch").notNull(),
    branch: text("branch").notNull(),
    headSha: text("head_sha"),
    languages: jsonb("languages").$type<Record<string, number>>().notNull().default({}),
    topics: jsonb("topics").$type<string[]>().notNull().default([]),
    license: text("license"),
    pushedAt: ts("pushed_at"),
    sizeKb: integer("size_kb").notNull().default(0),
    status: text("status", { enum: ["pending", "importing", "ready", "failed"] }).notNull().default("pending"),
    error: text("error"),
    fileCount: integer("file_count").notNull().default(0),
    dirCount: integer("dir_count").notNull().default(0),
    truncated: boolean("truncated").notNull().default(false),
    /** Bumped by every tree import; entries not seen by the latest one are removed. */
    generation: integer("generation").notNull().default(0),
    lastSyncedAt: ts("last_synced_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("sources_project_repo_idx").on(t.projectId, t.repoId)],
);

/** The imported tree: paths and sizes only. File contents are never stored. */
export const sourceFiles = pgTable(
  "source_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceId: uuid("source_id").notNull().references(() => sources.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    kind: text("kind", { enum: ["file", "dir", "submodule"] }).notNull(),
    size: integer("size"),
    blobSha: text("blob_sha"),
    language: text("language"),
    generation: integer("generation").notNull(),
  },
  (t) => [uniqueIndex("source_files_path_idx").on(t.sourceId, t.path)],
);

// ── The project map (stage 3) ────────────────────────────────────────────────────────────────────────────────
// Only how a person looks at a project: nothing here is part of the logical model (what exists and how it is
// related), and nothing here grants or limits access. One view per person and project.

/** Map settings of one person in one project: animation, labels, where they left the camera. */
export const mapViews = pgTable(
  "map_views",
  {
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    settings: jsonb("settings").$type<MapSettings>().notNull().default({}),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] })],
);

/** What a person changed about one node: where they put it (relative to its parent), its colour, size, label. */
export const mapNodeViews = pgTable(
  "map_node_views",
  {
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** atlas:project/…, atlas:source/…, atlas:file/…, or a display group atlas:group/<parent uuid>/<n>. */
    nodeId: text("node_id").notNull(),
    x: doublePrecision("x"),
    y: doublePrecision("y"),
    color: text("color").$type<MapColor>(),
    size: real("size"),
    label: boolean("label"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId, t.nodeId] })],
);

// ── Code analysis (stage 4) ──────────────────────────────────────────────────────────────────────────────────
// What the analysis read and what it concluded. File contents are still never stored: only the facts taken
// from them (import specifiers, route addresses, table names) and the architecture built from those facts.

/**
 * The facts of one file's contents, by blob: a file that did not change between commits is not fetched or read
 * again. Rows of blobs the repository no longer has are removed by the next analysis.
 */
export const sourceBlobFacts = pgTable(
  "source_blob_facts",
  {
    sourceId: uuid("source_id").notNull().references(() => sources.id, { onDelete: "cascade" }),
    blobSha: text("blob_sha").notNull(),
    /** The analysis version that read it: facts of an older version are read again. */
    version: integer("version").notNull(),
    facts: jsonb("facts").$type<FileFacts>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.sourceId, t.blobSha] })],
);

/** The architecture of one repository at one commit, and the state of the analysis. One row per repository. */
export const sourceAnalyses = pgTable("source_analyses", {
  sourceId: uuid("source_id").primaryKey().references(() => sources.id, { onDelete: "cascade" }),
  status: text("status", { enum: ["running", "ready", "failed"] }).notNull(),
  /** The commit `model` was built from. A failed or running refresh keeps the previous model. */
  headSha: text("head_sha"),
  version: integer("version").notNull(),
  model: jsonb("model").$type<ArchModel>(),
  error: text("error"),
  startedAt: ts("started_at").notNull().defaultNow(),
  analyzedAt: ts("analyzed_at"),
});


// ── Stage 6: AI agents over MCP (read-only). An agent is not part of any project's map (decision 26): it is a
// connection its owner made, limited to the projects the owner chose, and everything it asks is logged. ──

/** An access token of an agent. Only the SHA-256 of the token is kept; the token itself is shown once. */
export const agentTokens = pgTable(
  "agent_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    /** The last characters of the token, to tell tokens apart in the list. */
    hint: text("hint").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    lastUsedAt: ts("last_used_at"),
    revokedAt: ts("revoked_at"),
  },
  (t) => [index("agent_tokens_user_idx").on(t.userId)],
);

/** The projects a token may read. A deleted project drops out by itself. */
export const agentTokenProjects = pgTable(
  "agent_token_projects",
  {
    tokenId: uuid("token_id").notNull().references(() => agentTokens.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    /**
     * Stage 7: may this key work on tasks given to it in this project (task branches, changes, reports)? Off for
     * every key made before stage 7 and off unless the owner turns it on for this project explicitly.
     */
    tasks: boolean("tasks").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.tokenId, t.projectId] })],
);

/** What an agent asked: the tool, the project, whether it was answered. No arguments or answers are kept. */
export const agentEvents = pgTable(
  "agent_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenId: uuid("token_id").notNull().references(() => agentTokens.id, { onDelete: "cascade" }),
    tool: text("tool").notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    ok: boolean("ok").notNull(),
    /** An error code, never a message with data in it. */
    error: text("error"),
    at: ts("at").notNull().defaultNow(),
  },
  (t) => [index("agent_events_token_idx").on(t.tokenId, t.at)],
);

// ── Stage 7: tasks. A task belongs to a project and may point at parts of its map (architecture nodes, files and
// folders). People and agents are never nodes: the assignee is an agent key, kept on the task, not on the map. ──

export type TaskStatus = "created" | "in_progress" | "review" | "rework" | "done";
export type TaskPriority = "low" | "normal" | "high" | "urgent";

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    /** #1, #2… within the project. */
    number: integer("number").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    priority: text("priority").$type<TaskPriority>().notNull().default("normal"),
    status: text("status").$type<TaskStatus>().notNull().default("created"),
    /** Parts of the map the task is about: architecture node ids (atlas:arch/…). */
    nodes: jsonb("nodes").$type<string[]>().notNull().default([]),
    /** Files and folders of the repository the task may change (and the folders of its nodes). */
    paths: jsonb("paths").$type<string[]>().notNull().default([]),
    /** Whether a change may delete files inside the task's area. Off unless the owner turns it on. */
    allowDelete: boolean("allow_delete").notNull().default(false),
    /** The agent key the task is given to, or none (the owner does it). */
    assigneeTokenId: uuid("assignee_token_id").references(() => agentTokens.id, { onDelete: "set null" }),
    /** Git: the branch it starts from and the commit it started at; Atlas's own branch for the task and its head. */
    baseBranch: text("base_branch"),
    baseCommit: text("base_commit"),
    branch: text("branch"),
    headCommit: text("head_commit"),
    prNumber: integer("pr_number"),
    prUrl: text("pr_url"),
    createdBy: uuid("created_by").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("tasks_number_idx").on(t.projectId, t.number), index("tasks_assignee_idx").on(t.assigneeTokenId)],
);

/** The history of a task: who did what and when. Small facts only (statuses, commit ids, comments, a report). */
export const taskEvents = pgTable(
  "task_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    actor: text("actor").$type<"owner" | "agent" | "atlas">().notNull(),
    tokenId: uuid("token_id").references(() => agentTokens.id, { onDelete: "set null" }),
    type: text("type").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    at: ts("at").notNull().defaultNow(),
  },
  (t) => [index("task_events_task_idx").on(t.taskId, t.at)],
);
