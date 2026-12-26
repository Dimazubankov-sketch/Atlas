import app from "../dist/server/index.js";
import assert from "node:assert/strict";
const objects = new Map(),
  env = {
    BUCKET: {
      get: async (k) => objects.get(k),
      put: async (k, v) => {
        objects.set(k, {
          etag: crypto.randomUUID(),
          json: async () => JSON.parse(v),
        });
        return true;
      },
    },
  };
function client() {
  let cookie = "",
    id = "";
  const request = async (
    path,
    body,
    status = 200,
    method = body ? "POST" : "GET",
  ) => {
    const res = await app.fetch(
      new Request("https://example.org/workspace-api" + path, {
        method,
        body: JSON.stringify(body),
        headers: {
          Origin: "https://example.org",
          "Content-Type": "application/json",
          cookie,
          "X-Atlas-User": id,
        },
      }),
      env,
    );
    const json = await res.json();
    assert.equal(res.status, status, path + JSON.stringify(json).slice(0, 120));
    if (res.headers.has("set-cookie")) {
      cookie = res.headers.get("set-cookie").split(";")[0];
      id = json.user?.id || "";
    }
    return json;
  };
  request.cookie = () => cookie;
  return request;
}
const a = client(),
  b = client(),
  creds = {
    username: "one",
    password: crypto.randomUUID(),
    phone: "+70000000000",
    code: "000000",
  };
await a("/register", creds);
await b("/register", { ...creds, username: "two" });
const { project: p } = await a("/projects", {
  name: "Test",
  visibility: "private",
});
assert.equal((await b("/feed")).length, 0);
await b("/projects/" + p.id, undefined, 400);
await a(
  "/projects/" + p.id,
  { name: p.name, visibility: "public", rights: "CC0" },
  200,
  "PATCH",
);
assert.equal((await b("/like", { id: p.id, active: true }))[0].count, 1);
await b("/like", { id: p.id, active: true });
assert.equal((await a("/feed"))[0].count, 1);
await a("/logout", {});
await a("/projects", undefined, 401);
await a("/login", { ...creds, password: "bad-password" }, 401);
await a("/login", creds);
assert.equal((await a("/projects")).projects[0].id, p.id);
console.log(
  "OK: registration, isolation, visibility, reactions, logout, login",
);
const path = "/projects/" + p.id,
  history = path + "/history";
const blob = (t) => Buffer.from(t).toString("base64");
const files = {
  "README.md": blob("Atlas hello"),
  "src/chat.ts": blob("export function sendMessage(){}"),
  "index.html": blob("<h1>v1</h1>"),
};
const commit = { action: "commit", files, message: "first", base: null };
const first = await a(history, commit);
await a(history, commit, 409);
await a(history, { action: "branch", branch: "test" });
const second = await a(history, {
  ...commit,
  base: first.refs.main,
  branch: "test",
  message: "edit",
  files: { ...files, "index.html": blob("v2") },
});
assert.equal(second.refs.main, first.refs.main);
const pr = await a(history, { action: "pr", branch: "test" });
const merge = await a(history, {
  action: "merge",
  id: pr.prs[0].id,
  tip: pr.prs[0].tip,
});
assert.equal(merge.log[0].parents.length, 2);
assert.equal((await a(path + "/search?q=chat"))[0].path, "src/chat.ts");
assert.equal((await a(path + "/map")).map.nodes.length, 6);
assert.ok((await a(path + "/map?layer=architecture")).map.nodes.length > 2);
assert.equal(
  (await a(path + "/download?sha=" + first.refs.main))["index.html"],
  files["index.html"],
);
console.log(
  "OK: branches, stale commit, PR, merge, search, map, download",
  first.refs.main,
);
import { exportGit } from "../dist/server/index.js";
import { mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
const cwd = mkdtempSync(tmpdir() + "/atlas-git-");
try {
  const stream = await exportGit(env.BUCKET, p.id, merge);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd });
  execFileSync("git", ["fast-import", "--quiet"], {
    cwd,
    input: Buffer.from(await stream.arrayBuffer()),
  });
  assert.equal(
    execFileSync("git", ["rev-parse", "main"], { cwd }).toString().trim(),
    merge.refs.main,
  );
  console.log("OK: Git fast-import and commit identity");
} finally {
  rmSync(cwd, { recursive: true });
}
const { token } = await a("/keys", { project: p.id });
const call = () =>
  app.fetch(
    new Request("https://example.org/workspace-api/mcp", {
      method: "POST",
      headers: { Authorization: "Bearer " + token },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "search_code", arguments: { query: "chat" } },
      }),
    }),
    env,
  );
assert.match(JSON.stringify(await (await call()).json()), /chat.ts/);
await a("/keys", { id: (await a("/keys"))[0].id }, 200, "DELETE");
assert.equal((await call()).status, 401);
const forked = await b("/fork", { id: p.id });
const forkPath = "/projects/" + forked.id;
assert.equal((await b(forkPath)).project.visibility, "private");
assert.equal((await b(forkPath + "/history")).log.length, 1);
assert.equal((await b(forkPath + "/release")).live, undefined);
const context = await a(path + "/context");
import { writeFileSync } from "node:fs";
const dir = mkdtempSync(tmpdir() + "/atlas-mcp-");
try {
  writeFileSync(dir + "/context.json", JSON.stringify(context));
  const input =
    JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "read_file", arguments: { path: "src/chat.ts" } },
    }) + "\n";
  assert.match(
    execFileSync("node", ["dist/atlas-mcp.mjs", dir + "/context.json"], {
      input,
    }).toString(),
    /sendMessage/,
  );
  console.log("OK: local MCP, remote MCP and revocation");
} finally {
  rmSync(dir, { recursive: true });
}
const release = path + "/release";
const published = async () =>
  app.fetch(new Request("https://example.org/published/" + p.id + "/"), env);
const v1 = await a(release, { action: "publish", sha: merge.refs.main });
assert.equal(await (await published()).text(), "v2");
const next = await a(history, { ...commit, base: merge.refs.main });
assert.equal(await (await published()).text(), "v2");
const candidate = (await a(release, { action: "stage", sha: next.refs.main }))
  .staged;
const preview = async (client) =>
  app.fetch(
    new Request(
      "https://example.org/preview/" + p.id + "/" + candidate.id + "/",
      { headers: { cookie: client.cookie() } },
    ),
    env,
  );
assert.equal((await preview(b)).status, 404);
assert.match(await (await preview(a)).text(), /v1/);
assert.equal(await (await published()).text(), "v2");
await a(release, { action: "promote", id: "old" }, 409);
await a(release, { action: "promote", id: candidate.id });
assert.equal((await preview(a)).status, 404);
assert.match(await (await published()).text(), /v1/);
await a(release, { action: "rollback", id: v1.live });
assert.equal(await (await published()).text(), "v2");
assert.equal((await a(release)).limit, null);
await a(path, { name: p.name, visibility: "private" }, 200, "PATCH");
assert.equal((await published()).status, 404);
assert.equal((await a(release)).limit, 120000000);
await b("/public-zip?id=" + p.id, undefined, 403);
await a(release, { action: "stop" });
console.log(
  "OK: static releases, independent commits, rollback, private access and quotas",
);
await a(
  path,
  { name: p.name, visibility: "public", rights: "CC0" },
  200,
  "PATCH",
);
assert.equal(
  (await b("/follow", { handle: "one", active: true }))[0].following,
  true,
);
assert.equal(
  (await b("/follow", { handle: "one", active: false }))[0].following,
  false,
);
await a(path + "/map/view", { settings: { labels: false } }, 200, "PATCH");
assert.equal((await a(path + "/map")).view.settings.labels, false);
const node = (await a(path + "/map")).map.nodes[0][0];
await a(
  path + "/map/view",
  { nodes: { [node]: { network: [0.1, 0.2, 0], dna: [0.3, 0, 0.1] } } },
  200,
  "PATCH",
);
assert.deepEqual(
  (await a(path + "/map")).view.nodes[node].network,
  [0.1, 0.2, 0],
);
await a(path + "/map/view", { resetPositions: true }, 200, "PATCH");
assert.equal((await a(path + "/map")).view.nodes[node].network, undefined);
console.log("OK: subscriptions and saved map settings");
const propose = (key) =>
  app.fetch(
    new Request("https://example.org/workspace-api/mcp", {
      method: "POST",
      headers: { Authorization: "Bearer " + key },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "propose_changes",
          arguments: {
            revision: next.refs.main,
            message: "Propose caption",
            edits: [{ path: "index.html", text: "only in proposal" }],
          },
        },
      }),
    }),
    env,
  );
assert.ok(
  (await (await propose((await a("/keys", { project: p.id })).token)).json())
    .error,
);
const scoped = await a("/keys", { project: p.id, write: true });
const result = await (await propose(scoped.token)).json();
assert.ok(result.result.content.length);
assert.equal((await a(history)).refs.main, next.refs.main);
const request = JSON.parse(result.result.content[0].text).request;
assert.equal((await a(path + "/diff?pr=" + request))[0].path, "index.html");
console.log(
  "OK: read-only denial, scoped AI changes, review and unchanged main",
);
await a(release, { action: "domain", domain: "https://bad/path" }, 409);
await a(release, { action: "domain", domain: "app.example.org" });
await a(release, { action: "rollback", id: v1.live });
const pack = await a(path + "/vps");
assert.match(atob(pack.Caddyfile), /app\.example\.org/);
assert.equal(atob(pack["site/index.html"]), "v2");
assert.ok(!pack["site/src/chat.ts"]);
console.log("OK: domain validation and static server package");

await b("/note", { id: p.id, text: "Забрать позже", saved: true });
assert.equal((await b("/feed"))[0].note, "Забрать позже");
assert.equal((await a("/feed"))[0].note, undefined);
await b("/follow", { handle: "one", active: true });
const author = await b("/author?handle=one");
assert.equal(author.projects, 1);
assert.equal(author.followers, 1);
assert.equal(author.stars, 1);
await a("/projects", { name: "No terms", visibility: "public" }, 400);
await a(path, { name: p.name, visibility: "private" }, 200, "PATCH");
await b("/fork", { id: p.id }, 403);
assert.equal((await b("/author?handle=one")).stars, 0);
assert.equal((await b("/author?handle=one")).projects, 0);
console.log("OK: public stats, CC0 opt-in, private notes");
const deployCall = async (key, action, build, revision = next.refs.main) =>
  app.fetch(
    new Request("https://example.org/workspace-api/mcp", {
      method: "POST",
      headers: { Authorization: "Bearer " + key },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "deploy_main", arguments: { action, revision, build } },
      }),
    }),
    env,
  );
assert.ok((await (await deployCall(scoped.token, "stage")).json()).error);
const deployKey = (await a("/keys", { project: p.id, deploy: true })).token;
assert.equal((await deployCall(deployKey, "stage", null, "stale")).status, 409);
const staged = JSON.parse(
  (await (await deployCall(deployKey, "stage")).json()).result.content[0].text,
);
const charged = (await a(release)).used;
assert.ok(charged > 0);
assert.equal(
  (await deployCall(deployKey, "promote", staged.build)).status,
  200,
);
assert.equal((await a(release)).used, charged);
assert.equal((await a(release)).live, staged.build);
console.log(
  "OK: owner-only previews, scoped MCP deployment, no double billing",
);
const apps = Object.fromEntries(
  Array.from({ length: 11 }, (_, i) => [
    "apps/mod" + i + "/send.ts",
    blob("// unrelated\nexport function sendMessage(){return " + i + "}"),
  ]),
);
const testHistory = await a(history, {
  ...commit,
  files: apps,
  base: next.refs.main,
});
const hits = await a(path + "/search?q=sendMessage&path=apps/mod1");
assert.equal(hits.length, 1);
assert.equal(hits[0].path, "apps/mod1/send.ts");
assert.equal(hits[0].line, 2);
const mini = await app.fetch(
  new Request("https://example.org/workspace-api/mcp", {
    method: "POST",
    headers: { Authorization: "Bearer " + scoped.token },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: {
        name: "task_context",
        arguments: { query: "sendMessage", path: "apps/mod1", budget: 512 },
      },
    }),
  }),
  env,
);
const contextData = JSON.parse((await mini.json()).result.content[0].text);
assert.equal(contextData.revision, testHistory.refs.main);
assert.equal(contextData.data.files.length, 1);
assert.equal(contextData.data.files[0].path, "apps/mod1/send.ts");
assert.ok(JSON.stringify(contextData.data).length <= 512);
console.log(
  "OK: scoped camelCase lookup and limited MCP excerpts across 11 modules",
);
const tip = result.result && JSON.parse(result.result.content[0].text).sha;
await a(history, { action: "merge", id: request, tip: "stale" }, 409);
await a(history, { action: "close", id: request, tip });
await a(history, { action: "merge", id: request, tip }, 409);
const other = client();
await other("/login", creds);
assert.equal((await a("/sessions")).others, 1);
await a("/sessions", {}, 200, "DELETE");
await other("/session").then((s) => assert.equal(s.user, null));
assert.equal((await a("/sessions")).others, 0);
assert.ok((await b("/session")).user);
await a("/projects", { visibility: "public", name: "test" }, 405, "PUT");
console.log(
  "OK: isolated CC0 copy, closed and stale PRs, revocation of other sessions",
);
const findFile=async()=> (await a(path+"/files")).files.find(f=>f.path==="apps/mod1/send.ts").id
const sameId=await findFile(),savedNode="atlas:file/"+sameId
await a(path+"/map/view",{nodes:{[savedNode]:{network:[.1,-.15,0]}}},200,"PATCH")
await a(history,{...commit,files:{"a.ts":blob("export const value = 1"),...apps},base:testHistory.refs.main})
assert.equal(await findFile(),sameId)
assert.deepEqual((await a(path+"/map")).view.nodes[savedNode].network,[.1,-.15,0])
console.log("OK: stable file identity after insertion before a moved node")
const notebook=(await a("/projects",{name:"Journal",visibility:"private"})).project
const journal="/projects/"+notebook.id
const studioToken=(await a("/keys",{project:notebook.id,studio:true})).token
async function studioCall(token,name,args={}){
 return app.fetch(new Request("https://example.org/workspace-api/mcp",{method:"POST",headers:{Authorization:"Bearer "+token},body:JSON.stringify({jsonrpc:"2.0",id:2,method:name?"tools/call":"tools/list",params:{name,arguments:args}})}),env)
}
assert.equal((await (await studioCall(studioToken)).json()).result.tools.length,2)
const noteId="atlas:file/"+crypto.randomUUID()
const book={version:0,notes:[{id:noteId,title:"Private diary",text:"personal",links:[]}],scenes:{book:{tracks:[{ids:[noteId],seconds:5,points:[[0,0,0],[.1,0,0]]}],camera:{yaw:0,pitch:.1,zoom:2}}}}
assert.equal((await studioCall(studioToken,"save_studio",book)).status,200)
assert.equal((await studioCall(studioToken,"save_studio",book)).status,409)
assert.equal((await a(journal+"/book")).book.version,1)
await b(journal+"/book",undefined,400)
assert.match(JSON.stringify(await (await studioCall(studioToken,"read_studio")).json()),/Private diary/)
const mat={guide:"Guide",files:[{name:"SKILL.md",data:btoa("instructions")}]}
await a(journal+"/materials",mat)
const pub="/public-project?id="+notebook.id
await b(pub,undefined,403)
await a(journal,{name:notebook.name,visibility:"public",rights:"CC0"},200,"PATCH")
assert.deepEqual((await b(pub)).materials,mat)
assert.doesNotMatch(JSON.stringify(await b(pub)),/Private diary/)
await a(journal,{name:notebook.name,visibility:"private"},200,"PATCH")
await b(pub,undefined,403)
console.log("OK: private notebook, scoped MCP animation, publication and revocation")
