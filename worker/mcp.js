import { search, taskContext } from "./git.js";
export function rpc(req, snapshot, revision) {
  const reply = (result) => ({ jsonrpc: "2.0", id: req.id, result });
  const failure = (code, message) => ({
    jsonrpc: "2.0",
    id: req.id,
    error: { code, message },
  });
  if (!req.method || req.jsonrpc !== "2.0")
    return failure(-32600, "Invalid request");
  if (req.method === "initialize")
    return reply({
      protocolVersion: ["2025-11-25", "2025-06-18", "2025-03-26"].includes(
        req.params?.protocolVersion,
      )
        ? req.params.protocolVersion
        : "2025-03-26",
      capabilities: { tools: {} },
      serverInfo: { name: "atlas", version: "1.0.0" },
    });
  if (req.method.startsWith("notifications/")) return null;
  if (req.method === "ping") return reply({});
  const tools = [
    [
      "task_context",
      "Find up to five ranked code excerpts for a task. Set path to a folder such as apps/chat and budget to a character ceiling (512–8000).",
      ["query"],
    ],
    [
      "search_code",
      "Rank files and short snippets by keywords. Prefer short search terms.",
      ["query"],
    ],
    ["get_project_map", "Architecture and dependency edges for main", []],
    ["list_files", "Files below a path prefix, paginated", []],
    ["read_file", "Read a short range of lines of one file", ["path"]],
    ["get_knowledge", "List project documentation and summaries", []],
  ];
  if (req.method === "tools/list")
    return reply({
      tools: tools.map(([name, description, required]) => ({
        name,
        description,
        inputSchema: {
          type: "object",
          properties: {
            ...(name === "task_context"
              ? { budget: { type: "integer", minimum: 512, maximum: 8000 } }
              : {}),
            path: { type: "string" },
            query: { type: "string" },
            offset: { type: "integer", minimum: 0 },
          },
          required,
        },
        annotations: { readOnlyHint: true },
      })),
    });
  if (req.method !== "tools/call") return failure(-32601, "Method not found");
  const { name, arguments: a = {} } = req.params || {},
    offset = Math.max(0, Math.trunc(a.offset) || 0);
  let data;
  switch (name) {
    case "task_context":
      data = taskContext(snapshot, a);
      break;
    case "search_code":
      data = search(snapshot, String(a.query || "").slice(0, 256), a.path);
      break;
    case "get_project_map":
      data = {
        nodes: snapshot.model.nodes
          .slice(offset, offset + 50)
          .map(({ id, name, path, parent, kind }) => ({
            id,
            name,
            path,
            parent,
            kind,
          })),
        edges: snapshot.model.edges
          .slice(offset, offset + 50)
          .map(({ from, to, kind }) => ({ from, to, kind })),
      };
      break;
    case "list_files":
      data = Object.keys(snapshot.texts)
        .filter((k) => k.startsWith(a.path || ""))
        .slice(offset, offset + 100);
      break;
    case "get_knowledge":
      data = Object.keys(snapshot.texts)
        .filter((k) => /\.md$/i.test(k))
        .slice(offset, offset + 15)
        .map((path) => ({ path, summary: snapshot.texts[path].slice(0, 350) }));
      break;
    case "read_file":
      if (!Object.hasOwn(snapshot.texts, a.path))
        return failure(-32602, "Path not found");
      data = snapshot.texts[a.path]
        .split("\n")
        .slice(offset, offset + 100)
        .join("\n")
        .slice(0, 10000);
      break;
    default:
      return failure(-32602, "Unknown tool");
  }
  return reply({
    content: [{ type: "text", text: JSON.stringify({ revision, data }) }],
  });
}
