import { repoAction, encode } from "./git.js";
const fail = (message) => {
  throw Response.json({ message }, { status: 409 });
};
export const tool = {
  name: "propose_changes",
  description:
    "Create an isolated branch, commit full UTF-8 replacement files and open a pull request. Does not modify main or publish.",
  inputSchema: {
    type: "object",
    required: ["revision", "message", "edits"],
    properties: {
      revision: { type: "string" },
      message: { type: "string" },
      edits: {
        type: "array",
        items: {
          type: "object",
          properties: { path: { type: "string" }, text: { type: "string" } },
          required: ["path", "text"],
        },
      },
    },
  },
};
export async function propose(
  store,
  obj,
  state,
  member,
  key,
  revision,
  files,
  args,
) {
  if (
    !key.write ||
    revision !== args?.revision ||
    !args.message ||
    !Array.isArray(args.edits) ||
    !args.edits.length ||
    args.edits.length > 20
  )
    fail("Нет прав или устарела версия");
  const p = member.projects.find((p) => p.id === key.project),
    h = member.repos[p.id];
  const branch = "agent-" + crypto.randomUUID().slice(0, 12);
  for (const { path, text } of args.edits) {
    if (
      typeof path !== "string" ||
      typeof text !== "string" ||
      path in Object.prototype ||
      text.length > 300000
    )
      fail("Недопустимая правка");
    files[path] = encode(new TextEncoder().encode(text));
  }
  const action = (b) => repoAction(store, member, p, h, { ...b, branch });
  await action({ action: "branch" });
  await action({
    action: "commit",
    base: revision,
    files,
    message: "[AI] " + String(args.message),
  });
  await action({ action: "pr" });
  if (
    !(await store.put("workspace-v1.json", JSON.stringify(state), {
      onlyIf: { etagMatches: obj.etag },
    }))
  )
    fail("Повтори после обновления");
  return { branch, sha: h.refs[branch], request: h.prs[0].id };
}
