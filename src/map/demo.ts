import type { MapDto, MapEdgeTuple, MapNodeKind, MapNodeMeta, MapNodeTuple } from "@atlas/shared";

// TEST DATA for the map engine: reproducible synthetic projects (the same seed gives the same graph), used by the
// unit tests, the performance measurements and the development-only demonstration page. Never stored, never shown
// in a person's workspace: real projects get their map only from GET /api/projects/:id/map.

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

/** Mulberry32: a small seeded generator, so runs can be compared. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DIRS = ["src", "lib", "apps", "packages", "docs", "test", "ui", "api", "db", "core", "utils", "hooks", "views", "models", "routes", "services", "assets", "config"];
const EXT = ["ts", "tsx", "md", "json", "css", "sql", "yml"];

/**
 * A repository-shaped tree with about `files` files. `wide` adds one folder holding that many files (grouping);
 * `links` adds that many made-up cross relations (to load the drawing of many edges).
 */
export function syntheticMap(opts: { files: number; seed?: number; wide?: number; links?: number; name?: string }): MapDto {
  const rand = rng(opts.seed ?? 1);
  const nodes: MapNodeTuple[] = [];
  let next = 1;
  const add = (parent: number, kind: MapNodeKind, label: string, meta?: MapNodeMeta) => nodes.push([`atlas:${kind === "project" || kind === "source" ? kind : "file"}/${uuid(next++)}`, parent, kind, label, meta]) - 1;
  const project = add(-1, "project", opts.name ?? `Тестовый проект · ${opts.files}`, { description: "Синтетические тестовые данные" });
  const source = add(project, "source", "test/synthetic", { state: "ok" });
  let left = opts.files;
  const fill = (dir: number, depth: number, share: number) => {
    const here = Math.max(1, Math.min(left, Math.round(share * (0.15 + rand() * 0.25))));
    for (let i = 0; i < here && left > 0; i++, left--) add(dir, "file", `${DIRS[(i * 7 + depth) % DIRS.length]}-${i}.${EXT[Math.floor(rand() * EXT.length)]}`, { size: Math.floor(200 + rand() * rand() * 60_000), language: "TypeScript" });
    const rest = share - here;
    if (rest <= 0 || depth > 9) return;
    const subs = Math.max(1, Math.min(9, Math.round(2 + rand() * 6)));
    const weights = Array.from({ length: subs }, () => 0.2 + rand());
    const total = weights.reduce((a, b) => a + b, 0);
    weights.forEach((w, i) => {
      if (left <= 0) return;
      const d = add(dir, "dir", `${DIRS[Math.floor(rand() * DIRS.length)]}${depth}${i}`);
      fill(d, depth + 1, (rest * w) / total);
    });
  };
  if (opts.wide) {
    const d = add(source, "dir", "generated");
    for (let i = 0; i < opts.wide; i++) add(d, "file", `chunk-${String(i).padStart(4, "0")}.js`, { size: 1000 + i });
  }
  fill(source, 0, opts.files);
  while (left-- > 0) add(source, "file", `extra-${left}.ts`, { size: 500 });
  const edges: MapEdgeTuple[] = [];
  for (let i = 0; i < (opts.links ?? 0); i++) {
    const a = 2 + Math.floor(rand() * (nodes.length - 2)), b = 2 + Math.floor(rand() * (nodes.length - 2));
    if (a !== b) edges.push([a, b, "depends_on"]);
  }
  return { project: { id: uuid(0), name: nodes[0]![3] }, sources: [{ node: nodes[source]![0], fullName: "test/synthetic", htmlUrl: "https://example.invalid/test/synthetic", branch: "main", commit: null, status: "ready", truncated: false }], nodes, edges };
}

/**
 * Every node and relation kind the engine can draw, in one small made-up project: applications on several
 * servers, a shared database, an API and environments. People and agents are never drawn: the map shows what a project is made of,
 * not who works on it (docs/DECISIONS.md, 26). It shows how Atlas Infrastructure will
 * look (docs/INFRASTRUCTURE.md); none of it is connected to anything real.
 */
export function infraDemoMap(): MapDto {
  const nodes: MapNodeTuple[] = [];
  let next = 1;
  const add = (parent: number, kind: MapNodeKind, label: string, meta?: MapNodeMeta) => nodes.push([`atlas:file/${uuid(next++)}`, parent, kind, label, meta]) - 1;
  nodes.push([`atlas:project/${uuid(0)}`, -1, "project", "Демонстрация инфраструктуры", { description: "Тестовые данные: ни один сервер не подключён" }]);
  const repoA = add(0, "source", "demo/platform", { state: "ok" });
  const repoB = add(0, "source", "demo/mobile", { state: "busy" });
  for (const [repo, names] of [[repoA, ["apps", "packages", "deploy", "README.md"]], [repoB, ["ios", "android", "shared"]]] as const) {
    for (const n of names) add(repo, n.includes(".") ? "file" : "dir", n, n.includes(".") ? { size: 4200, language: "Markdown" } : undefined);
  }
  const web = add(0, "app", "Веб-приложение", { state: "ok" });
  const chat = add(0, "app", "Чаты", { state: "ok" });
  const worker = add(0, "service", "Очередь задач", { state: "warn" });
  const api = add(0, "api", "Публичный API", { state: "ok" });
  const db = add(0, "database", "PostgreSQL", { state: "ok" });
  const cache = add(0, "database", "Кэш", { state: "unknown" });
  const prod = add(0, "environment", "production");
  const preview = add(0, "environment", "preview");
  const s1 = add(prod, "server", "vps-01", { serverType: "vps", provider: "Демо-провайдер", region: "eu", state: "ok", environment: "production" });
  const s2 = add(prod, "server", "vps-02", { serverType: "vps", provider: "Демо-провайдер", region: "eu", state: "ok", environment: "production" });
  const s3 = add(prod, "server", "db-01", { serverType: "dedicated", provider: "Демо-провайдер", state: "ok", environment: "production" });
  const s4 = add(preview, "server", "стенд", { serverType: "physical", state: "error", environment: "preview" });
  add(prod, "deployment", "v1.8.2", { environment: "production", state: "ok" });
  add(0, "doc", "Архитектура");
  const edges: MapEdgeTuple[] = [
    // Many to many: one app on several servers, one server with several apps.
    [web, s1, "runs_on"], [web, s2, "runs_on"], [chat, s2, "runs_on"], [worker, s2, "runs_on"], [web, s4, "runs_on"],
    [db, s3, "runs_on"], [cache, s1, "runs_on"],
    [web, api, "calls_api"], [chat, api, "calls_api"], [api, db, "uses_database"], [worker, db, "uses_database"], [chat, cache, "uses_database"],
    [s1, s3, "network"], [s2, s3, "network"],
    [web, repoA, "depends_on"], [chat, repoA, "depends_on"], [worker, repoA, "depends_on"],
  ];
  return { project: { id: uuid(0), name: nodes[0]![3] }, sources: [], nodes, edges };
}
