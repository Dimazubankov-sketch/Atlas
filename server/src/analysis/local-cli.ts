import { analyseDirectory } from "./local.js";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: analyse <path to a git checkout> [--json]");
  process.exit(2);
}
const t = Date.now();
const { model, files, analysed } = analyseDirectory(dir);
if (process.argv.includes("--json")) console.log(JSON.stringify(model, null, 1));
else {
  const name = new Map(model.nodes.map((n) => [n.id, n]));
  const full = (id: string): string => {
    const n = name.get(id)!;
    return n.parent ? `${full(n.parent)} › ${n.name}` : n.name;
  };
  console.log(`${files} files, ${analysed} read, ${Date.now() - t} ms`, model.counters);
  for (const n of model.nodes) console.log(`${"  ".repeat(n.parent ? (name.get(n.parent)!.parent ? 2 : 1) : 0)}[${n.kind}${n.confidence === "inferred" ? "?" : ""}] ${n.name}  (${n.files})${n.routes ? `  routes: ${n.routes.length}` : ""}${n.tables ? `  tables: ${n.tables.length}` : ""}`);
  console.log("\nrelations:");
  for (const e of model.edges.filter((x) => process.argv.includes("--all") || x.rollup || !model.edges.some((r) => r.rollup))) console.log(`  ${full(e.from)}  —${e.kind}${e.confidence === "inferred" ? "?" : ""} ×${e.weight}→  ${full(e.to)}`);
  if (process.env.DEBUG_NODE) for (const e of model.edges.filter((x) => !x.rollup && (full(x.from).includes(process.env.DEBUG_NODE!) || full(x.to).includes(process.env.DEBUG_NODE!)))) console.log(`  ${full(e.from)}  —${e.kind}${e.confidence === "inferred" ? "?" : ""} ×${e.weight}→  ${full(e.to)}   e.g. ${e.evidence[0]?.path}:${e.evidence[0]?.line} ${e.evidence[0]?.note}`);
  console.log("\nnotes:\n  " + model.notes.join("\n  "));
}
