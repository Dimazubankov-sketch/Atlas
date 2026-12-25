import { z } from "zod";

// Stage 6: AI agents connect to Atlas over MCP and read the structured context of a project: its architecture,
// files, documents and code. Read-only. An agent is never a node of the map (docs/DECISIONS.md, 26): it is a
// connection its owner made, limited to the projects the owner chose, and every request is logged.

/** Every agent token starts with this, so a leaked one is easy to recognise (and to search for in a repository). */
export const AGENT_TOKEN_PREFIX = "atlas_at_";
/** At most this many tokens per person, and projects per token. */
export const AGENT_TOKENS_MAX = 20;
export const AGENT_PROJECTS_MAX = 50;

export const agentTokenCreateSchema = z.object({
  name: z.string().trim().min(1).max(60),
  projects: z.array(z.uuid()).min(1).max(AGENT_PROJECTS_MAX),
  /**
   * Stage 7: projects (a subset of `projects`) where the key may also work on the tasks given to it: its own task
   * branches, changes inside the task's area, reports. Never the main branch, never a merge. Empty: read-only.
   */
  taskProjects: z.array(z.uuid()).max(AGENT_PROJECTS_MAX).default([]),
});
export type AgentTokenCreate = z.infer<typeof agentTokenCreateSchema>;

export interface AgentTokenDto {
  id: string;
  name: string;
  /** The last characters of the token. */
  hint: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  /** `tasks`: the key may work on tasks given to it in this project (stage 7). */
  projects: { id: string; name: string; tasks: boolean }[];
}

/** The answer to creating a token: the token itself, shown once and never again. */
export interface AgentTokenCreatedDto {
  token: AgentTokenDto;
  secret: string;
}

export interface AgentEventDto {
  tool: string;
  project: { id: string; name: string } | null;
  ok: boolean;
  error: string | null;
  at: string;
}

/** The read-only tools Atlas's MCP server offers. */
export const MCP_TOOLS = ["list_projects", "get_architecture", "get_node", "get_dependencies", "list_files", "read_file", "get_file_context", "search_docs"] as const;
/** Stage 7: tools for tasks given to the key. Only a key with the task right in that project may call them. */
export const MCP_TASK_TOOLS = ["list_tasks", "get_task", "start_task", "propose_changes", "submit_report"] as const;
export type McpTool = (typeof MCP_TOOLS)[number];
export type McpTaskTool = (typeof MCP_TASK_TOOLS)[number];
/** The MCP protocol version Atlas speaks (Streamable HTTP, JSON responses, no sessions). */
export const MCP_PROTOCOL_VERSION = "2025-06-18";
