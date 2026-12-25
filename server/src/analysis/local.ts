// The analysis of a local Git checkout, without GitHub: for tests on real repositories and for looking at what
// the analysis concludes (pnpm --filter @atlas/server analyse /path/to/repository).
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { assemble, type TreeEntry } from "./assemble.js";
import { extract, readable, type FileFacts } from "./extract.js";

export const MAX_FILE_BYTES = 400_000;

export function analyseDirectory(dir: string, sourceId = "00000000-0000-0000-0000-000000000000") {
  const paths = execFileSync("git", ["-C", dir, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }).split("\0").filter(Boolean);
  const tree: TreeEntry[] = [];
  const dirs = new Set<string>();
  const facts = new Map<string, FileFacts>();
  for (const path of paths) {
    for (let d = path; d.includes("/"); ) {
      d = d.slice(0, d.lastIndexOf("/"));
      if (dirs.has(d)) break;
      dirs.add(d);
    }
    tree.push({ path, kind: "file" });
    if (!readable(path)) continue;
    try {
      if (statSync(join(dir, path)).size <= MAX_FILE_BYTES) facts.set(path, extract(path, readFileSync(join(dir, path), "utf8")));
    } catch {
      // a broken link or a file removed from the working tree
    }
  }
  for (const d of dirs) tree.push({ path: d, kind: "dir" });
  return { model: assemble(sourceId, tree, facts), files: paths.length, analysed: facts.size };
}
