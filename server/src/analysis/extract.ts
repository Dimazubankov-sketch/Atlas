// Stage 4, step 1: what one file says, read from its text alone. Pure functions, no network and no database: the
// same text always gives the same facts, so facts are kept per blob and a file that did not change is never read
// again. Nothing here decides what the architecture is; that is assemble.ts, which sees all files together.
//
// The reading is deliberately shallow (a scanner and patterns, not a compiler): it must work on any repository
// without installing its dependencies, in milliseconds per file. What it can get wrong is listed in docs/ANALYSIS.md.

export interface FileFacts {
  /** Module specifiers the file imports, re-exports or requires, with the line. */
  imports?: [spec: string, line: number][];
  /** Local name → "specifier#name exported there", for names that are later mounted as route groups. */
  names?: Record<string, string>;
  /** Route definitions: app.get("/x"), router.post("/y"), { method, url }. */
  routes?: [method: string, path: string, line: number, owner?: string][];
  /** Route groups mounted from another module: register(routes, { prefix }), use("/x", router). */
  mounts?: [name: string, prefix: string, line: number][];
  /**
   * A group of routes written in place with a prefix of its own: register(async (api) => { … }, { prefix: "/api" }).
   * The lines of its body: routes and mounts written there get the prefix.
   */
  wraps?: [prefix: string, fromLine: number, toLine: number][];
  /** Addresses passed to something that looks like an HTTP call: fetch("/api/x"), api.post("/y"). */
  calls?: [method: string | null, path: string, line: number][];
  /** Tables declared here: pgTable("x"), CREATE TABLE x, model X. */
  tables?: [name: string, line: number][];
  /** package.json */
  pkg?: { name?: string; deps: string[]; devDeps: string[]; scripts: string[]; workspaces?: string[]; bin?: boolean; main?: boolean };
  /** tsconfig.json: import aliases. */
  ts?: { baseUrl?: string; paths?: Record<string, string[]> };
  /** pnpm-workspace.yaml */
  workspaces?: string[];
  /** docker-compose: service → image. */
  compose?: [service: string, image: string][];
  /** A Markdown document (stage 5): its title, its sections, and the repository paths it points at. */
  doc?: { title: string; headings: [text: string, level: number, line: number][]; links: string[] };
}

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const SKIP_DIR = /(?:^|\/)(?:node_modules|dist|build|out|coverage|vendor|\.next|\.nuxt|\.turbo|\.git|__snapshots__|public)\//;
const SKIP_FILE = /(?:\.min\.[cm]?js|\.d\.ts|\.map|\.generated\.[jt]s)$/;

/** What kind of reading a path gets, or null when the analysis does not read it at all. */
export function readable(path: string): "code" | "package" | "tsconfig" | "workspace" | "compose" | "sql" | "prisma" | "doc" | null {
  if (SKIP_DIR.test(path)) return null;
  if (/\.(?:md|mdx|markdown)$/i.test(path)) return /(?:^|\/)(?:CHANGELOG|LICENSE|CODE_OF_CONDUCT)[^/]*$/i.test(path) ? null : "doc";
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (name === "package.json") return "package";
  if (/^tsconfig(?:\.[\w-]+)?\.json$/.test(name) || name === "jsconfig.json") return "tsconfig";
  if (name === "pnpm-workspace.yaml") return "workspace";
  if (/^(?:docker-)?compose(?:\.[\w-]+)*\.ya?ml$/.test(name)) return "compose";
  if (name === "schema.prisma") return "prisma";
  if (name.endsWith(".sql")) return /(?:^|\/)(?:migrations?|drizzle|schema|sql|db|database|prisma)\//i.test(path) ? "sql" : null;
  if (SKIP_FILE.test(name)) return null;
  return CODE.test(name) ? "code" : null;
}

/**
 * The text with comments blanked out (line structure kept, so line numbers stay true). Strings and template
 * literals are left as they are. Regular-expression literals are not recognised: one that contains a quote can
 * confuse the scanner until the end of its line, which costs at most the facts of that line.
 */
export function stripComments(src: string): string {
  let out = "";
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i]!;
    const d = src[i + 1];
    if (c === "/" && d === "/") {
      while (i < n && src[i] !== "\n") i++;
    } else if (c === "/" && d === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end < 0 ? n : end + 2;
      for (; i < stop; i++) out += src[i] === "\n" ? "\n" : " ";
    } else if (c === '"' || c === "'" || c === "`") {
      const start = i++;
      while (i < n && src[i] !== c) {
        if (src[i] === "\\") i++;
        // A plain string never spans lines: an unbalanced quote (an apostrophe in JSX text) ends with its line.
        else if (src[i] === "\n" && c !== "`") break;
        i++;
      }
      out += src.slice(start, Math.min(n, ++i));
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Closing brace → its opening brace, with strings and template text skipped (the text has no comments already). */
function bracePairs(src: string): Map<number, number> {
  const pairs = new Map<number, number>();
  const stack: number[] = [];
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < src.length && src[i] !== c; i++) {
        if (src[i] === "\\") i++;
        else if (src[i] === "\n" && c !== "`") break;
      }
    } else if (c === "{") stack.push(i);
    else if (c === "}" && stack.length) pairs.set(i, stack.pop()!);
  }
  return pairs;
}

const lineAt = (starts: number[], pos: number) => {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
};

const METHODS = "get|post|put|patch|delete|options|head|all";
/** Names that carry an HTTP call when a path is their first argument (after an optional method). */
const CALLEE = /(?:^|\.)(?:fetch|request|api\w*|http\w*|ajax|axios|get|post|put|patch|del|delete|call|send|json|load|query|mutate|upload|download)$/i;
/** `${…}` in an address becomes one path parameter; a query string is not part of the route. */
const normalise = (p: string) => {
  let s = p.replace(/\$\{[^}]*\}/g, ":p").replace(/[?#].*$/, "");
  if (s.length > 1) s = s.replace(/\/+$/, "");
  return s;
};

export function extractCode(source: string): FileFacts {
  const src = stripComments(source);
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) starts.push(i + 1);
  const facts: FileFacts = {};
  let m: RegExpExecArray | null;

  // ── imports ──
  const imports: [string, number][] = [];
  const names: Record<string, string> = {};
  const seen = new Set<string>();
  const add = (spec: string, pos: number) => {
    if (!spec || spec.length > 300 || seen.has(spec)) return;
    seen.add(spec);
    imports.push([spec, lineAt(starts, pos)]);
  };
  // With a clause («import a, { b } from»), `from` is required; without one the string follows at once.
  const importRe = /\bimport\s+(type\s+)?(?:([^'"`;()]*?)\s*\bfrom\s*)?(['"])([^'"\n]+)\3/g;
  while ((m = importRe.exec(src))) {
    const clause = m[2] ?? "";
    add(m[4]!, m.index);
    if (m[1]) continue;
    // import A, { b, c as d }, * as e from "…"
    for (const part of clause.replace(/[{}]/g, ",").split(",")) {
      const t = part.trim();
      if (!t || t.startsWith("type ")) continue;
      const local = /\bas\s+([\w$]+)$/.exec(t)?.[1] ?? (/^[\w$]+$/.test(t) ? t : null);
      // "specifier#name as exported there" (a default or namespace import has no such name).
      const original = /^([\w$]+)\s+as\s+/.exec(t)?.[1] ?? (part.includes("*") ? "" : t);
      if (local) names[local] = `${m[4]!}#${/^[\w$]+$/.test(original) ? original : ""}`;
    }
  }
  const exportRe = /\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(['"])([^'"\n]+)\1/g;
  while ((m = exportRe.exec(src))) add(m[2]!, m.index);
  const dynRe = /\b(?:import|require)\s*\(\s*(['"`])([^'"`\n$]+)\1\s*\)/g;
  while ((m = dynRe.exec(src))) add(m[2]!, m.index);
  if (imports.length) facts.imports = imports;

  // ── routes: something.get("/path" …) and { method: "GET", url: "/path" } ──
  const routes: [string, string, number, string?][] = [];
  // The exported name a route is written under: one file may hold several route groups mounted at different prefixes.
  const exported: [number, string][] = [];
  const exportDeclRe = /^export\s+(?:default\s+)?(?:async\s+)?(?:const|let|var|function\*?)\s+([\w$]+)/gm;
  while ((m = exportDeclRe.exec(src))) exported.push([m.index, m[1]!]);
  const ownerAt = (pos: number) => {
    let name: string | undefined;
    for (const [at, n] of exported) {
      if (at > pos) break;
      name = n;
    }
    return name;
  };
  const route = (method: string, path: string, pos: number) => {
    const owner = ownerAt(pos);
    routes.push(owner ? [method, path, lineAt(starts, pos), owner] : [method, path, lineAt(starts, pos)]);
  };
  const routeRe = new RegExp(`([\\w$]+)\\.(${METHODS})\\s*(?:<[^()]{0,200}?>)?\\(\\s*(['"\`])(\\/[^'"\`\\n]*)\\3`, "g");
  const candidates: { callee: string; method: string; path: string; pos: number }[] = [];
  while ((m = routeRe.exec(src))) candidates.push({ callee: m[1]!, method: m[2]!.toUpperCase(), path: normalise(m[4]!), pos: m.index });
  const objRe = /method:\s*(['"])([A-Za-z]+)\1\s*,[^{}]{0,300}?\burl:\s*(['"`])(\/[^'"`\n]*)\3|\burl:\s*(['"`])(\/[^'"`\n]*)\5\s*,[^{}]{0,300}?method:\s*(['"])([A-Za-z]+)\7/g;
  while ((m = objRe.exec(src))) {
    route((m[2] ?? m[8])!.toUpperCase(), normalise((m[4] ?? m[6])!), m.index);
  }

  // ── mounts ──
  const mounts: [string, string, number][] = [];
  const regRe = /\.register\(\s*([A-Za-z_$][\w$]*)\s*(?:,\s*\{[^{}]*?\bprefix:\s*(['"`])([^'"`\n]*)\2[^{}]*\})?\s*\)/g;
  while ((m = regRe.exec(src))) mounts.push([m[1]!, m[3] ?? "", lineAt(starts, m.index)]);
  const useRe = /\.use\(\s*(['"`])(\/[^'"`\n]*)\1\s*,\s*([A-Za-z_$][\w$]*)\s*\)/g;
  while ((m = useRe.exec(src))) mounts.push([m[3]!, m[2]!, lineAt(starts, m.index)]);
  if (mounts.length) facts.mounts = mounts;
  const wraps: [string, number, number][] = [];
  const wrapRe = /\}\s*,\s*\{\s*prefix:\s*(['"`])(\/[^'"`\n]*)\1\s*\}\s*,?\s*\)/g;
  let pairs: Map<number, number> | null = null;
  while ((m = wrapRe.exec(src))) {
    pairs ??= bracePairs(src);
    const open = pairs.get(m.index);
    if (open !== undefined) wraps.push([m[2]!, lineAt(starts, open), lineAt(starts, m.index)]);
  }
  if (wraps.length) facts.wraps = wraps;

  // ── calls: an address given to something that looks like an HTTP client ──
  const calls: [string | null, string, number][] = [];
  const callRe = new RegExp(`([\\w$.]+)\\s*(?:<[^()]{0,200}?>)?\\(\\s*(?:(['"])(${METHODS})\\2\\s*,\\s*)?(['"\`])(\\/[^'"\`\\n]*)\\4`, "gi");
  const callAt = new Map<number, [string | null, string, number]>();
  while ((m = callRe.exec(src))) {
    const callee = m[1]!;
    if (!CALLEE.test(callee)) continue;
    const last = callee.slice(callee.lastIndexOf(".") + 1).toLowerCase();
    const method = m[3] ? m[3].toUpperCase() : /^(get|post|put|patch|delete)$/.test(last) ? last.toUpperCase() : last === "del" ? "DELETE" : null;
    const path = normalise(m[5]!);
    if (path.length > 1 && !path.startsWith("//")) callAt.set(m.index, [method, path, lineAt(starts, m.index)]);
  }
  // fetch(url, { method: "POST" }): the method follows the address.
  for (const [pos, call] of callAt) {
    if (call[0]) continue;
    const after = /^[^;]{0,200}?\bmethod:\s*(['"])([A-Za-z]+)\1/.exec(src.slice(pos, pos + 320));
    if (after) call[0] = after[2]!.toUpperCase();
  }
  // The same text is a route definition in a server and a call in a client. Which one it is depends on the
  // component the file belongs to, so both readings are kept and assemble.ts takes the one that fits.
  for (const c of candidates) route(c.method === "ALL" ? "*" : c.method, c.path, c.pos);
  calls.push(...callAt.values());
  if (routes.length) facts.routes = routes;
  if (calls.length) facts.calls = calls;
  if (Object.keys(names).length && (mounts.length || routes.length)) {
    // Only the names a mount refers to are worth keeping.
    const used = new Set(mounts.map((x) => x[0]));
    const kept = Object.fromEntries(Object.entries(names).filter(([k]) => used.has(k)));
    if (Object.keys(kept).length) facts.names = kept;
  }

  // ── tables declared in code (Drizzle, Knex-style schema builders, TypeORM, Sequelize) ──
  const tables: [string, number][] = [];
  const tableRe = /\b(?:pgTable|mysqlTable|sqliteTable|createTable|defineTable)\s*(?:<[^()]{0,120}?>)?\(\s*(['"`])([\w.$-]{1,80})\1|@Entity\(\s*(['"`])([\w.$-]{1,80})\3|\.define\(\s*(['"`])([\w.$-]{1,80})\5\s*,\s*\{/g;
  while ((m = tableRe.exec(src))) tables.push([(m[2] ?? m[4] ?? m[6])!, lineAt(starts, m.index)]);
  if (tables.length) facts.tables = tables;
  return facts;
}

const json = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    // tsconfig allows comments and trailing commas.
    try {
      return JSON.parse(stripComments(text).replace(/,\s*([}\]])/g, "$1"));
    } catch {
      return null;
    }
  }
};
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function extractPackage(text: string): FileFacts {
  const p = json(text) as Record<string, unknown> | null;
  if (!p || typeof p !== "object") return {};
  const keys = (v: unknown) => (v && typeof v === "object" ? Object.keys(v as object) : []);
  const ws = Array.isArray(p.workspaces) ? strings(p.workspaces) : strings((p.workspaces as { packages?: unknown } | undefined)?.packages);
  return {
    pkg: {
      ...(typeof p.name === "string" ? { name: p.name } : {}),
      deps: [...keys(p.dependencies), ...keys(p.peerDependencies), ...keys(p.optionalDependencies)],
      devDeps: keys(p.devDependencies),
      scripts: keys(p.scripts),
      ...(ws.length ? { workspaces: ws } : {}),
      ...(p.bin ? { bin: true } : {}),
      ...(p.main || p.exports || p.module ? { main: true } : {}),
    },
  };
}

export function extractTsconfig(text: string): FileFacts {
  const p = json(text) as { compilerOptions?: { baseUrl?: unknown; paths?: unknown } } | null;
  const o = p?.compilerOptions;
  if (!o || typeof o !== "object") return {};
  const paths: Record<string, string[]> = {};
  if (o.paths && typeof o.paths === "object") for (const [k, v] of Object.entries(o.paths as object)) if (strings(v).length) paths[k] = strings(v);
  if (typeof o.baseUrl !== "string" && !Object.keys(paths).length) return {};
  return { ts: { ...(typeof o.baseUrl === "string" ? { baseUrl: o.baseUrl } : {}), ...(Object.keys(paths).length ? { paths } : {}) } };
}

/** pnpm-workspace.yaml: the list under `packages:`. */
export function extractWorkspace(text: string): FileFacts {
  const out: string[] = [];
  let inside = false;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/#.*$/, "");
    if (/^packages\s*:/.test(line)) inside = true;
    else if (inside && /^\s*-\s*/.test(line)) out.push(line.replace(/^\s*-\s*/, "").trim().replace(/^['"]|['"]$/g, ""));
    else if (inside && /^\S/.test(line)) inside = false;
  }
  return out.length ? { workspaces: out.filter(Boolean) } : {};
}

/** docker-compose: service names and their images, read by indentation (no YAML library, no anchors). */
export function extractCompose(text: string): FileFacts {
  const out: [string, string][] = [];
  let inServices = false, indent = -1, current = "";
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+#.*$/, "");
    if (!line.trim()) continue;
    const pad = line.length - line.trimStart().length;
    if (pad === 0) {
      inServices = /^services\s*:/.test(line);
      indent = -1;
      continue;
    }
    if (!inServices) continue;
    if (indent < 0) indent = pad;
    if (pad === indent) current = /^\s*([\w.-]+)\s*:/.exec(line)?.[1] ?? "";
    else if (current) {
      const image = /^\s*image\s*:\s*['"]?([^'"\s]+)/.exec(line)?.[1];
      if (image) out.push([current, image.replace(/\$\{[^}]*\}/g, "")]);
    }
  }
  return out.length ? { compose: out } : {};
}

export function extractSql(text: string): FileFacts {
  const tables: [string, number][] = [];
  const src = text.replace(/--[^\n]*/g, "");
  const re = /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?(?:["`]?[\w$]+["`]?\.)?["`]?([\w$]{1,80})["`]?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) tables.push([m[1]!, src.slice(0, m.index).split("\n").length]);
  return tables.length ? { tables } : {};
}

export function extractPrisma(text: string): FileFacts {
  const tables: [string, number][] = [];
  const re = /^\s*model\s+(\w+)\s*\{/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) tables.push([m[1]!, text.slice(0, m.index).split("\n").length]);
  return tables.length ? { tables } : {};
}

/**
 * A Markdown document: the first heading (or the file name), up to 60 headings, and up to 200 paths it points at:
 * relative links ([text](../src/x.ts)) and paths written as code (`apps/web/src`). Web addresses are not paths.
 */
export function extractDoc(path: string, text: string): FileFacts {
  const headings: [string, number, number][] = [];
  const links = new Set<string>();
  let fence = false;
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^\s*(```|~~~)/.test(line)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h && headings.length < 60) headings.push([h[2]!.replace(/[*_`]/g, "").slice(0, 160), h[1]!.length, i + 1]);
    let m: RegExpExecArray | null;
    const link = /\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
    while ((m = link.exec(line)) && links.size < 200) {
      const target = m[1]!.split("#")[0]!;
      if (target && !/^[a-z][a-z0-9+.-]*:/i.test(target) && !target.startsWith("//")) links.add(`rel:${target}`);
    }
    const code = /`([A-Za-z0-9_.@-]+(?:\/[A-Za-z0-9_.@[\]-]+)+\/?)`/g;
    while ((m = code.exec(line)) && links.size < 200) links.add(`root:${m[1]!.replace(/\/$/, "")}`);
  }
  const name = path.slice(path.lastIndexOf("/") + 1);
  return { doc: { title: headings.find((x) => x[1] === 1)?.[0] ?? headings[0]?.[0] ?? name, headings, links: [...links] } };
}

/** The facts of one file, by what kind of file it is. */
export function extract(path: string, text: string): FileFacts {
  switch (readable(path)) {
    case "code":
      return extractCode(text);
    case "package":
      return extractPackage(text);
    case "tsconfig":
      return extractTsconfig(text);
    case "workspace":
      return extractWorkspace(text);
    case "compose":
      return extractCompose(text);
    case "sql":
      return extractSql(text);
    case "prisma":
      return extractPrisma(text);
    case "doc":
      return extractDoc(path, text);
    default:
      return {};
  }
}
