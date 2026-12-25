// Stage 4, step 2: the architecture of one repository, concluded from the facts of all its files (extract.ts).
// A pure function: the same tree and facts always give the same model, with the same node ids.
//
//   components   packages named by manifests (package.json, workspaces): confirmed by the manifest
//   kind         app · service · package: inferred from what the manifest depends on
//   modules      folders of a component's source root (two levels where a folder only groups others): structure
//   API groups   routes of a service by the first part of their address: confirmed by the route definitions
//   databases    engines the code imports a driver for (confirmed) or only a compose file names (inferred)
//   relations    imports resolved to files (confirmed), calls matched to routes, driver and ORM imports
import { createHash } from "node:crypto";
import { ARCH_VERSION, type ArchConfidence, type ArchDoc, type ArchEdge, type ArchEdgeKind, type ArchEvidence, type ArchModel, type ArchNode, type ArchNodeKind, type ArchOrigin } from "../../../shared/architecture";
import type { FileFacts } from "./extract.js";

export interface TreeEntry {
  path: string;
  kind: "file" | "dir" | "submodule";
}

const EVIDENCE_MAX = 6;
const EXT = [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs", ".json"];
const TESTS = /(?:^|\/)(?:e2e[\w-]*|__tests__|__mocks__|tests?|fixtures|stories)\/|\.(?:test|spec|e2e|stories)\.[cm]?[jt]sx?$|(?:^|\/)(?:vite|vitest|playwright|jest|tsup|drizzle|eslint|tailwind|postcss|webpack|rollup)[\w.-]*\.config\.[cm]?[jt]s$/;
const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;

const SERVICE = ["fastify", "express", "koa", "@nestjs/core", "hono", "@hapi/hapi", "restify", "polka", "@trpc/server", "h3", "elysia"];
const APP = ["react", "react-dom", "vue", "svelte", "@angular/core", "solid-js", "preact", "next", "nuxt", "@remix-run/react", "astro", "react-native", "expo", "electron"];
const TECH: Record<string, string> = {
  react: "React", vue: "Vue", svelte: "Svelte", "@angular/core": "Angular", next: "Next.js", nuxt: "Nuxt", vite: "Vite", "solid-js": "Solid", preact: "Preact", astro: "Astro", electron: "Electron", "react-native": "React Native",
  fastify: "Fastify", express: "Express", koa: "Koa", "@nestjs/core": "NestJS", hono: "Hono", "@trpc/server": "tRPC",
  "drizzle-orm": "Drizzle ORM", "@prisma/client": "Prisma", typeorm: "TypeORM", sequelize: "Sequelize", knex: "Knex", kysely: "Kysely", mongoose: "Mongoose",
  pg: "PostgreSQL", postgres: "PostgreSQL", mysql2: "MySQL", "better-sqlite3": "SQLite", mongodb: "MongoDB", redis: "Redis", ioredis: "Redis",
  tailwindcss: "Tailwind CSS", "@tanstack/react-query": "TanStack Query", zod: "Zod", typescript: "TypeScript", "socket.io": "Socket.IO", ws: "WebSocket", graphql: "GraphQL",
};
/** Import specifier → database engine; "" = an ORM or query builder that does not name the engine itself. */
const ENGINE: [RegExp, string][] = [
  [/^(?:pg|pg-pool|postgres|@neondatabase\/serverless|@vercel\/postgres|drizzle-orm\/(?:node-postgres|pg-core|postgres-js|neon-http|neon-serverless|vercel-postgres|pglite))(?:\/|$)/, "PostgreSQL"],
  [/^(?:mysql2?|mariadb|@planetscale\/database|drizzle-orm\/(?:mysql2|mysql-core|planetscale-serverless))(?:\/|$)/, "MySQL"],
  [/^(?:better-sqlite3|sqlite3?|@libsql\/client|drizzle-orm\/(?:better-sqlite3|sqlite-core|libsql|bun-sqlite|d1))(?:\/|$)/, "SQLite"],
  [/^(?:mongodb|mongoose)(?:\/|$)/, "MongoDB"],
  [/^(?:redis|ioredis|@upstash\/redis)(?:\/|$)/, "Redis"],
  [/^(?:drizzle-orm|@prisma\/client|typeorm|sequelize|knex|kysely|@mikro-orm\/core|objection)(?:\/|$)/, ""],
];
const IMAGE: [RegExp, string][] = [
  [/(?:^|\/)(?:postgres|postgis|timescale|pgvector)\b/, "PostgreSQL"],
  [/(?:^|\/)(?:mysql|mariadb)\b/, "MySQL"],
  [/(?:^|\/)mongo\b/, "MongoDB"],
  [/(?:^|\/)(?:redis|valkey|keydb)\b/, "Redis"],
];

const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const baseOf = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const under = (p: string, dir: string) => dir === "" || p === dir || p.startsWith(dir + "/");
const join = (a: string, b: string) => {
  const parts = (a ? a.split("/") : []).concat(b.split("/"));
  const out: string[] = [];
  for (const s of parts) {
    if (s === "" || s === ".") continue;
    if (s === "..") {
      if (!out.length) return null; // above the repository
      out.pop();
    } else out.push(s);
  }
  return out.join("/");
};
/** A UUID that depends only on the repository and the node's key: the same node keeps its id across analyses. */
export const archUuid = (sourceId: string, key: string) => {
  const h = createHash("sha1").update(`${sourceId}\n${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const globToRe = (g: string) => new RegExp("^" + g.replace(/^\.\//, "").replace(/\/+$/, "").replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]+").replace(/\u0000/g, ".*") + "$");
const segs = (p: string) => p.split("/").filter(Boolean);
const isParam = (s: string) => s.startsWith(":") || s === "*" || /^\{.*\}$/.test(s) || /^\[.*\]$/.test(s);
const samePath = (a: string[], b: string[]) => a.length === b.length && a.every((s, i) => s === b[i] || isParam(s) || isParam(b[i]!));
const plural = (n: number, one: string, few: string, many: string) => {
  const d = n % 10, h = n % 100;
  return `${n} ${d === 1 && h !== 11 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many}`;
};

interface Component {
  dir: string;
  name: string;
  kind: ArchNodeKind;
  id: string;
  root: string;
  pkg?: NonNullable<FileFacts["pkg"]>;
  manifest?: string;
}

export function assemble(sourceId: string, tree: TreeEntry[], facts: Map<string, FileFacts>): Omit<ArchModel, "stats"> & { counters: { imports: number; unresolved: number; routes: number; calls: number; matchedCalls: number; tables: number } } {
  const files = new Set(tree.filter((t) => t.kind === "file").map((t) => t.path));
  const dirs = new Set(tree.filter((t) => t.kind === "dir").map((t) => t.path));
  const code = [...files].filter((p) => CODE.test(p) && facts.has(p)).sort();
  const notes: string[] = [];
  const nodes = new Map<string, ArchNode>();
  const edges = new Map<string, ArchEdge>();
  const counters = { imports: 0, unresolved: 0, routes: 0, calls: 0, matchedCalls: 0, tables: 0 };

  const node = (key: string, n: Omit<ArchNode, "id" | "files" | "evidence"> & { evidence?: ArchEvidence[] }) => {
    const id = archUuid(sourceId, key);
    nodes.set(id, { files: 0, evidence: [], ...n, id });
    return id;
  };
  const edge = (from: string, to: string, kind: ArchEdgeKind, confidence: ArchConfidence, origin: ArchOrigin, ev: ArchEvidence, rollup = false) => {
    if (from === to) return;
    const key = `${from}>${to}>${kind}>${rollup ? 1 : 0}`;
    let e = edges.get(key);
    if (!e) edges.set(key, (e = { from, to, kind, weight: 0, confidence, origin, evidence: [], ...(rollup ? { rollup: true } : {}) }));
    e.weight++;
    // One confirmed place makes the relation a fact, whatever else only suggests it.
    if (confidence === "confirmed") e.confidence = "confirmed";
    if (e.evidence.length < EVIDENCE_MAX) e.evidence.push(ev);
  };

  // ── components: what the manifests name ──
  const manifests = [...facts].filter(([p, f]) => baseOf(p) === "package.json" && f.pkg).map(([p, f]) => ({ path: p, dir: dirOf(p), pkg: f.pkg! }));
  const rootPkg = manifests.find((m) => m.dir === "");
  const patterns = [...(rootPkg?.pkg.workspaces ?? []), ...(facts.get("pnpm-workspace.yaml")?.workspaces ?? [])].filter((g) => !g.startsWith("!")).map(globToRe);
  let members = manifests.filter((m) => m.dir !== "" && (!patterns.length || patterns.some((re) => re.test(m.dir))));
  // A manifest outside the declared workspaces is still a package of its own.
  if (patterns.length) members = members.concat(manifests.filter((m) => m.dir !== "" && !members.includes(m)));
  // A package inside another package (examples, fixtures): the outer one is the component.
  members = members.filter((m) => !members.some((o) => o !== m && under(m.dir, o.dir) && o.dir !== m.dir && o.dir.length < m.dir.length));
  const components: Component[] = [];
  const classify = (pkg: NonNullable<FileFacts["pkg"]> | undefined, dir: string): { kind: ArchNodeKind; why: string; tech: string[] } => {
    const all = pkg ? [...pkg.deps, ...pkg.devDeps] : [];
    const tech = [...new Set(all.map((d) => TECH[d]).filter((t): t is string => !!t && t !== "TypeScript"))].slice(0, 8);
    const service = pkg?.deps.find((d) => SERVICE.includes(d));
    const app = all.find((d) => APP.includes(d));
    const html = files.has(join(dir, "index.html") ?? "") || files.has(join(dir, "public/index.html") ?? "");
    if (app && (html || ["next", "nuxt", "astro", "react-native", "expo", "electron", "@remix-run/react"].includes(app) || !service)) {
      // A library of components depends on the framework too, but has no page of its own and is not started.
      const started = html || pkg!.scripts.some((s) => ["dev", "start", "serve", "preview"].includes(s));
      if (started) return { kind: "app", why: `Приложение: манифест подключает ${TECH[app] ?? app}${html ? ", в папке есть index.html" : ""}.`, tech };
    }
    if (service) return { kind: "service", why: `Сервис: манифест подключает серверный фреймворк ${TECH[service] ?? service}.`, tech };
    return { kind: "package", why: pkg ? "Пакет: в манифесте нет ни серверного фреймворка, ни запускаемого интерфейса." : "Репозиторий без манифеста пакета: показан как один компонент.", tech };
  };
  const addComponent = (dir: string, pkg: NonNullable<FileFacts["pkg"]> | undefined, manifest: string | undefined) => {
    const c = classify(pkg, dir);
    const name = pkg?.name ?? (dir ? baseOf(dir) : "репозиторий");
    const src = join(dir, "src") ?? "";
    const root = dirs.has(src) && code.some((p) => under(p, src)) ? src : dir;
    const id = node(`c:${dir}`, {
      parent: null, kind: c.kind, name, path: dir || undefined,
      // That the package exists is a fact of its manifest; what kind of thing it is, a conclusion from its dependencies.
      confidence: manifest ? "confirmed" : "inferred", origin: manifest ? "manifest" : "structure", why: c.why,
      ...(c.tech.length ? { tech: c.tech } : {}),
      evidence: manifest ? [{ path: manifest, note: pkg?.name }] : [],
    });
    components.push({ dir, name, kind: c.kind, id, root, pkg, manifest });
  };
  for (const m of members) addComponent(m.dir, m.pkg, m.path);
  // Code that belongs to no member package: the repository itself is a component (a single-package repository,
  // or scripts at the root of a workspace).
  const outside = code.filter((p) => !TESTS.test(p) && !components.some((c) => under(p, c.dir)));
  if (!components.length || outside.length >= (components.length ? 3 : 0)) addComponent("", rootPkg?.pkg, rootPkg?.path);
  components.sort((a, b) => b.dir.length - a.dir.length); // deepest first: a file belongs to the nearest package
  const componentOf = (p: string) => components.find((c) => under(p, c.dir));
  const byName = new Map(components.filter((c) => c.pkg?.name).map((c) => [c.pkg!.name!, c]));

  // ── modules: folders of the source root; a folder that only groups other folders opens into them ──
  const owner = new Map<string, string>(); // file → node id
  const moduleNode = (c: Component, dir: string, parent: string, count: number) =>
    node(`m:${dir}`, {
      parent, kind: "module", name: baseOf(dir), path: dir, confidence: "confirmed", origin: "structure",
      why: `Модуль: папка ${dir} компонента ${c.name}, ${plural(count, "файл", "файла", "файлов")} кода.`,
    });
  for (const c of components) {
    const mine = code.filter((p) => componentOf(p) === c && !TESTS.test(p));
    const top = new Map<string, string[]>();
    for (const p of mine) {
      const rel = under(p, c.root) && c.root ? p.slice(c.root.length + 1) : c.root ? null : p;
      const first = rel && rel.includes("/") ? rel.slice(0, rel.indexOf("/")) : null;
      if (first === null) owner.set(p, c.id);
      else (top.get(first) ?? top.set(first, []).get(first)!).push(p);
    }
    for (const [name, list] of top) {
      const dir = join(c.root, name)!;
      const id = moduleNode(c, dir, c.id, list.length);
      const sub = new Map<string, string[]>();
      for (const p of list) {
        const rel = p.slice(dir.length + 1);
        if (rel.includes("/")) (sub.get(rel.slice(0, rel.indexOf("/"))) ?? sub.set(rel.slice(0, rel.indexOf("/")), []).get(rel.slice(0, rel.indexOf("/")))!).push(p);
      }
      const big = [...sub].filter(([, l]) => l.length >= 2);
      const inside = big.reduce((s, [, l]) => s + l.length, 0);
      // A grouping folder: at least three real sub-folders that hold most of what is in it.
      const groups = big.length >= 3 && inside >= list.length * 0.6;
      for (const p of list) owner.set(p, id);
      if (groups) for (const [subName, l] of sub) {
        const subId = moduleNode(c, `${dir}/${subName}`, id, l.length);
        for (const p of l) owner.set(p, subId);
      }
    }
  }
  for (const [, id] of owner) nodes.get(id)!.files++;
  // A component counts everything inside it.
  for (const n of nodes.values()) if (n.kind === "module") for (let p = n.parent; p; p = nodes.get(p)!.parent) nodes.get(p)!.files += n.files;

  const ancestor = (a: string, b: string) => {
    for (let p: string | null = b; p; p = nodes.get(p)!.parent) if (p === a) return true;
    return false;
  };
  const componentNode = (id: string) => {
    let n = nodes.get(id)!;
    while (n.parent) n = nodes.get(n.parent)!;
    return n.id;
  };
  /** A relation between two places, and its sum between their components when they differ. */
  const relate = (from: string, to: string, kind: ArchEdgeKind, confidence: ArchConfidence, origin: ArchOrigin, ev: ArchEvidence) => {
    if (from === to || ancestor(from, to) || ancestor(to, from)) return;
    edge(from, to, kind, confidence, origin, ev);
    const a = componentNode(from), b = componentNode(to);
    if (a !== b && (a !== from || b !== to)) edge(a, b, kind, confidence, origin, ev, true);
  };

  // ── imports: resolved to a file of the tree, or to a package of the workspace ──
  const tsconfigs = [...facts].filter(([p, f]) => f.ts && /(?:^|\/)(?:tsconfig|jsconfig)\.json$/.test(p)).map(([p, f]) => ({ dir: dirOf(p), ts: f.ts! }));
  const aliasesFor = (p: string) => tsconfigs.filter((t) => under(p, t.dir)).sort((a, b) => b.dir.length - a.dir.length);
  const toFile = (base: string | null): string | null => {
    if (base === null) return null;
    if (files.has(base)) return base;
    for (const e of EXT) if (files.has(base + e)) return base + e;
    // "./x.js" written for a TypeScript file x.ts
    const bare = base.replace(/\.[cm]?jsx?$/, "");
    if (bare !== base) for (const e of [".ts", ".tsx", ".mts", ".cts"]) if (files.has(bare + e)) return bare + e;
    for (const e of EXT) if (files.has(`${base}/index${e}`)) return `${base}/index${e}`;
    return null;
  };
  const external = new Map<string, [spec: string, line: number][]>(); // file → packages it imports
  const resolved = new Map<string, Map<string, string>>(); // file → specifier → file
  for (const p of code) {
    const f = facts.get(p)!;
    const mineOwner = owner.get(p);
    for (const [spec, line] of f.imports ?? []) {
      let target: string | null = null;
      let targetNode: string | null = null;
      let local = false;
      if (spec.startsWith(".")) {
        local = true;
        target = toFile(join(dirOf(p), spec));
      } else {
        for (const t of aliasesFor(p)) {
          for (const [pattern, to] of Object.entries(t.ts.paths ?? {})) {
            const star = pattern.indexOf("*");
            const hit = star < 0 ? spec === pattern : spec.startsWith(pattern.slice(0, star)) && spec.endsWith(pattern.slice(star + 1));
            if (!hit) continue;
            local = true;
            const rest = star < 0 ? "" : spec.slice(star, spec.length - (pattern.length - star - 1));
            for (const candidate of to) if ((target = toFile(join(join(t.dir, t.ts.baseUrl ?? ".") ?? "", candidate.replace("*", rest))))) break;
            if (target) break;
          }
          if (local) break;
        }
        if (!local) {
          const pkg = [...byName.keys()].find((n) => spec === n || spec.startsWith(n + "/"));
          if (pkg) {
            const c = byName.get(pkg)!;
            local = true;
            target = spec === pkg ? null : toFile(join(c.dir, spec.slice(pkg.length + 1)));
            targetNode = (target && owner.get(target)) || c.id;
          } else (external.get(p) ?? external.set(p, []).get(p)!).push([spec, line]);
        }
      }
      if (!local) continue;
      counters.imports++;
      if (target) {
        (resolved.get(p) ?? resolved.set(p, new Map()).get(p)!).set(spec, target);
        targetNode ??= owner.get(target) ?? null;
      }
      if (!targetNode) {
        // Styles, images, JSON and generated files are not code of the map; anything else that leads nowhere is counted.
        if (!target && !/\.(?:css|scss|sass|less|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|mp3|mp4|wav|json|md|txt|html|wasm)(?:\?.*)?$/.test(spec)) counters.unresolved++;
        continue;
      }
      if (mineOwner) relate(mineOwner, targetNode, "depends_on", "confirmed", "imports", { path: p, line, note: spec });
    }
  }

  // ── routes of services: full addresses through the mounts, then groups by the first part of the address ──
  interface Route { method: string; path: string; file: string; line: number; sure: boolean }
  const routes: (Route & { component: Component })[] = [];
  for (const c of components.filter((x) => x.kind === "service")) {
    const mine = code.filter((p) => componentOf(p) === c && !TESTS.test(p) && facts.get(p)!.routes);
    // file → [exported name ("" = the whole file), prefix, sure]
    const prefixes = new Map<string, [string, string, boolean][]>();
    const mounting = code.filter((p) => componentOf(p) === c && facts.get(p)!.mounts);
    const queue = mounting.map((p) => ({ file: p, base: "", sure: true }));
    const done = new Set<string>();
    while (queue.length) {
      const { file, base, sure } = queue.shift()!;
      const f = facts.get(file)!;
      // What is written inside a group with a prefix of its own gets that prefix (outer groups first).
      for (const [name, prefix, line] of f.mounts ?? []) {
        const wrap = wrapAt(f, line);
        const [spec, exported] = (f.names?.[name] ?? "#").split("#") as [string, string];
        const target = spec ? resolved.get(file)?.get(spec) : undefined;
        if (!target || componentOf(target) !== c) continue;
        const full = base + wrap + prefix;
        const key = `${target}|${exported}|${full}`;
        if (done.has(key)) continue;
        done.add(key);
        (prefixes.get(target) ?? prefixes.set(target, []).get(target)!).push([exported, full, sure]);
        if (facts.get(target)?.mounts) queue.push({ file: target, base: full, sure });
      }
    }
    for (const p of mine) {
      const list = prefixes.get(p) ?? [];
      const owners = new Set(list.map((x) => x[0]).filter(Boolean));
      for (const [method, path, line, name] of facts.get(p)!.routes!) {
        // The group this route is written under, by its exported name; otherwise the only mount of the file.
        const hit = list.find((x) => x[0] && x[0] === name) ?? (list.length === 1 || (!owners.size && list.length) ? list[0] : list.find((x) => !x[0]));
        const prefix = (hit ? hit[1] : "") + wrapAt(facts.get(p)!, line);
        const full = (prefix + (path === "/" && prefix ? "" : path)).replace(/\/{2,}/g, "/") || "/";
        routes.push({ method, path: full, file: p, line, sure: hit ? hit[2] : true, component: c });
      }
    }
  }
  counters.routes = routes.length;
  const apiOf = new Map<Route, string>();
  for (const c of components.filter((x) => x.kind === "service")) {
    const mine = routes.filter((r) => r.component === c);
    if (!mine.length) continue;
    // Groups by the leading parts of the address. A part that most addresses share (/api, /api/v1) is not a
    // group of its own: it is opened into the parts that follow it.
    const groups = new Map<string, Route[]>();
    const rest: Route[] = [];
    const split = (list: Route[], at: number, prefix: string) => {
      const by = new Map<string, Route[]>();
      for (const r of list) {
        const part = segs(r.path)[at];
        (by.get(part && !isParam(part) ? part : "") ?? by.set(part && !isParam(part) ? part : "", []).get(part && !isParam(part) ? part : "")!).push(r);
      }
      for (const [part, l] of by) {
        const next = new Set(l.map((r) => segs(r.path)[at + 1]).filter((x) => x && !isParam(x)));
        // Lonely addresses (/health, /me) share one group, so the map is not littered with single routes.
        if (!part || l.length < 2) rest.push(...l);
        else if (at < 2 && l.length >= 6 && l.length >= list.length * 0.6 && next.size >= 3) split(l, at + 1, `${prefix}/${part}`);
        else groups.set(`${prefix}/${part}`, l);
      }
    };
    split(mine, 0, "");
    if (rest.length) groups.set("", rest);
    for (const [name, list] of groups) {
      const filesOf = [...new Set(list.map((r) => r.file))];
      const label = name || "прочие маршруты";
      const id = node(`api:${c.dir}:${name}`, {
        parent: c.id, kind: "api", name: label, ...(filesOf.length === 1 ? { path: filesOf[0] } : {}),
        confidence: "confirmed", origin: "routes",
        why: name
          ? `Группа API: ${plural(list.length, "маршрут", "маршрута", "маршрутов")} сервиса ${c.name}, адреса которых начинаются с ${label}.`
          : `Отдельные маршруты сервиса ${c.name}, не входящие в другие группы: ${plural(list.length, "маршрут", "маршрута", "маршрутов")}.`,
        evidence: filesOf.slice(0, EVIDENCE_MAX).map((p) => ({ path: p, line: list.find((r) => r.file === p)!.line })),
        routes: list.map((r) => ({ method: r.method, path: r.path, file: r.file, line: r.line })).sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method)).slice(0, 300),
      });
      nodes.get(id)!.files = filesOf.length;
      for (const r of list) {
        apiOf.set(r, id);
        // Where the group is written: the module that holds its handlers.
        const o = owner.get(r.file);
        if (o && o !== c.id) edge(id, o, "depends_on", "confirmed", "routes", { path: r.file, line: r.line, note: `${r.method} ${r.path}` });
      }
    }
  }

  // ── calls from the other components, matched to those routes ──
  const table = routes.map((r) => ({ r, s: segs(r.path) }));
  // What a client may leave out of an address because its HTTP helper adds it: the leading parts routes share.
  const bases = new Set<string>();
  for (const { s } of table) for (let k = 1; k <= Math.min(2, s.length - 1); k++) if (!s.slice(0, k).some(isParam)) bases.add(s.slice(0, k).join("/"));
  if (table.length) for (const p of code) {
    const c = componentOf(p);
    const from = owner.get(p);
    if (!c || !from || c.kind === "service") continue;
    for (const [method, path, line] of facts.get(p)!.calls ?? []) {
      counters.calls++;
      const s = segs(path);
      if (!s.length) continue;
      const fits = (r: Route) => !method || r.method === "*" || r.method === method;
      // Among the routes an address fits, the one that shares the most literal parts with it.
      const best = (list: typeof table, parts: string[]) => {
        let top: (typeof table)[number] | undefined, score = -1;
        for (const t of list) {
          const n = t.s.reduce((k, x, i) => k + (x === parts[parts.length - t.s.length + i] ? 1 : 0), 0);
          if (n > score) (top = t), (score = n);
        }
        return top;
      };
      let hit = best(table.filter((t) => samePath(t.s, s) && fits(t.r)), s);
      // The same method and the same address, written in full on both sides: a fact, not a guess.
      let sure = !!hit && !!method && hit.r.method === method && s.some((x) => !isParam(x));
      if (!hit) hit = best(table.filter((t) => samePath(t.s, s)), s);
      if (!hit) {
        // The address without the part the client's helper adds, or with a part the server adds: never certain.
        for (const b of bases) if ((hit = best(table.filter((t) => samePath(t.s, [...b.split("/"), ...s]) && fits(t.r)), [...b.split("/"), ...s]))) break;
        if (!hit && s.length >= 2 && !s.every(isParam)) hit = best(table.filter((t) => t.s.length > s.length && samePath(t.s.slice(-s.length), s) && fits(t.r)).map((t) => ({ r: t.r, s: t.s.slice(-s.length) })), s);
        sure = false;
      }
      if (!hit) continue;
      counters.matchedCalls++;
      relate(from, apiOf.get(hit.r)!, "calls_api", sure ? "confirmed" : "inferred", "routes", { path: p, line, note: `${method ?? "?"} ${path} → ${hit.r.method} ${hit.r.path}` });
    }
  }

  // ── databases ──
  const composed = new Map<string, ArchEvidence>();
  for (const [p, f] of facts) for (const [service, image] of f.compose ?? []) {
    const engine = IMAGE.find(([re]) => re.test(image))?.[1];
    if (engine && !composed.has(engine)) composed.set(engine, { path: p, note: `${service}: ${image}` });
  }
  const used = new Map<string, { file: string; line: number; spec: string }[]>(); // engine ("" = through an ORM) → places
  for (const [p, list] of external) {
    if (TESTS.test(p)) continue;
    for (const [spec, line] of list) {
      const engine = ENGINE.find(([re]) => re.test(spec))?.[1];
      if (engine !== undefined) (used.get(engine) ?? used.set(engine, []).get(engine)!).push({ file: p, line, spec });
    }
  }
  const named = [...new Set([...used.keys()].filter(Boolean))];
  const sql = named.filter((e) => e !== "Redis" && e !== "MongoDB");
  // An ORM import says "a database", not which one: it is the engine the code names elsewhere, or the compose file's.
  const generic = sql.length === 1 ? sql[0]! : !sql.length ? ([...composed.keys()].find((e) => e !== "Redis" && e !== "MongoDB") ?? (used.has("") ? "База данных" : "")) : "";
  const tables = [...facts].filter(([p, f]) => f.tables && !TESTS.test(p)).flatMap(([p, f]) => f.tables!.map(([name, line]) => ({ name, path: p, line })));
  const engines = new Set([...named, ...composed.keys(), ...(generic ? [generic] : [])]);
  const dbId = new Map<string, string>();
  for (const engine of engines) {
    const direct = used.get(engine) ?? [];
    const viaOrm = engine === generic ? (used.get("") ?? []) : [];
    const mineTables = engine === generic || (engines.size === 1) ? [...new Map(tables.map((t) => [t.name, t])).values()] : [];
    const confirmed = direct.length > 0;
    const ev: ArchEvidence[] = [
      ...direct.slice(0, 3).map((u) => ({ path: u.file, line: u.line, note: u.spec })),
      ...(composed.has(engine) ? [composed.get(engine)!] : []),
      ...mineTables.slice(0, 2).map((t) => ({ path: t.path, line: t.line, note: `таблица ${t.name}` })),
    ].slice(0, EVIDENCE_MAX);
    counters.tables += mineTables.length;
    const id = node(`db:${engine}`, {
      parent: null, kind: "database", name: engine,
      confidence: confirmed ? "confirmed" : "inferred", origin: confirmed ? "imports" : composed.has(engine) ? "compose" : "imports",
      why: confirmed
        ? `База данных: код подключает драйвер ${engine}${mineTables.length ? `, в схеме ${plural(mineTables.length, "таблица", "таблицы", "таблиц")}` : ""}.`
        : composed.has(engine)
          ? `База данных названа в docker-compose (${composed.get(engine)!.note}). Драйвера в коде анализ не нашёл, поэтому это предположение.`
          : "Код работает с базой через ORM, но движок базы в коде не назван.",
      evidence: ev,
      ...(mineTables.length ? { tables: mineTables.map((t) => t.name).sort().slice(0, 500) } : {}),
    });
    dbId.set(engine, id);
    for (const u of [...direct, ...viaOrm]) {
      const o = owner.get(u.file);
      if (o) relate(o, id, "uses_database", direct.includes(u) ? "confirmed" : "inferred", "imports", { path: u.file, line: u.line, note: u.spec });
    }
  }

  // ── what the analysis did not do ──
  const other = [...files].filter((p) => /\.(?:py|go|rs|java|kt|rb|php|cs|swift|c|cc|cpp|h)$/.test(p)).length;
  if (other) notes.push(`В репозитории ${plural(other, "файл", "файла", "файлов")} на языках, которые анализ пока не читает (Python, Go, Rust, Java и другие): их связи на карте не показаны.`);
  if (counters.unresolved) notes.push(`${plural(counters.unresolved, "импорт", "импорта", "импортов")} не удалось привести к файлу репозитория (сгенерированный код, нестандартные псевдонимы путей).`);
  if (counters.calls > counters.matchedCalls && routes.length) notes.push(`Из ${plural(counters.calls, "обращения", "обращений", "обращений")} к адресам, похожих на вызов API, с маршрутами сервисов совпали ${counters.matchedCalls}. Остальные не показаны: это могут быть адреса страниц или внешних сервисов.`);
  if (!components.some((c) => c.manifest)) notes.push("Манифестов пакетов (package.json) не найдено: компоненты определены только по папкам.");

  const order: Record<ArchNodeKind, number> = { app: 0, service: 1, package: 2, database: 3, api: 4, module: 5 };
  // ── documents (stage 5): what each Markdown file of the repository is about ──
  const places = [...nodes.values()].filter((n) => n.path && n.kind !== "api").sort((a, b) => b.path!.length - a.path!.length);
  // The node a path belongs to: the deepest whose folder (or file) holds it.
  const nodeAt = (path: string) => places.find((n) => under(path, n.path!));
  const docs: ArchDoc[] = [];
  for (const [path, f] of [...facts].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!f.doc) continue;
    const about = new Map<string, "inside" | "links">();
    const home = nodeAt(path);
    if (home) about.set(home.id, "inside");
    const links = new Set<string>();
    for (const l of f.doc.links) {
      const target = (l.startsWith("rel:") ? join(dirOf(path), l.slice(4)) : l.slice(5))?.replace(/\/$/, "");
      if (!target || target === path || !(files.has(target) || dirs.has(target))) continue;
      links.add(target);
      const n = nodeAt(target);
      if (n && !about.has(n.id)) about.set(n.id, "links");
    }
    docs.push({ path, title: f.doc.title, headings: f.doc.headings, about: [...about].map(([node, reason]) => ({ node, reason })), links: [...links].sort() });
  }

  return {
    version: ARCH_VERSION,
    docs,
    // Parents before children, then a fixed order: the same input always gives the same list.
    nodes: [...nodes.values()].sort((a, b) => depth(nodes, a) - depth(nodes, b) || order[a.kind] - order[b.kind] || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
    edges: [...edges.values()].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.kind.localeCompare(b.kind)),
    notes,
    counters,
  };
}

/** The prefixes of the in-place groups a line is written in, outermost first. */
function wrapAt(f: FileFacts, line: number) {
  return (f.wraps ?? [])
    .filter(([, from, to]) => line >= from && line <= to)
    .sort((a, b) => a[1] - b[1])
    .map((w) => w[0])
    .join("");
}

function depth(nodes: Map<string, ArchNode>, n: ArchNode) {
  let d = 0;
  for (let p = n.parent; p; p = nodes.get(p)!.parent) d++;
  return d;
}
