import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { readFileSync, readdirSync } from "node:fs";
import { assemble, type TreeEntry } from "./server/src/analysis/assemble";
import { extract } from "./server/src/analysis/extract";

function snapshot() {
  const paths = [
    "README.md",
    "package.json",
    "server/package.json",
    "index.html",
    ...["src", "server/src", "shared"].flatMap((dir) =>
      readdirSync(dir, { recursive: true, encoding: "utf8" })
        .filter((f) => /\.(tsx?|css)$/.test(f))
        .map((f) => dir + "/" + f),
    ),
  ];
  const texts = Object.fromEntries(
    paths.map((p) => [p, readFileSync(p, "utf8")]),
  );
  const tree: TreeEntry[] = paths.map((path) => ({ path, kind: "file" }));
  const dirs = new Set<string>();
  for (const p of paths) {
    const pieces = p.split("/");
    while (pieces.length > 1) {
      pieces.pop();
      dirs.add(pieces.join("/"));
    }
  }
  for (const path of dirs) tree.push({ path, kind: "dir" });
  tree.sort((a, b) => (a.path < b.path ? -1 : 1));
  const model = assemble(
    "00000000-0000-4000-8000-000000000002",
    tree,
    new Map(paths.map((p) => [p, extract(p, texts[p]!)])),
  );
  return { texts, tree, model };
}
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "snapshot",
      enforce: "pre",
      transform(code, id) {
        if (id.endsWith("/src/local.ts"))
          return code.replace("__ATLAS_SNAPSHOT__", () =>
            JSON.stringify(mode === "server" ? {} : snapshot()),
          );
      },
    },
  ],
  define: { "import.meta.env.VITE_LOCAL": JSON.stringify(mode !== "server") },
  resolve: {
    alias: {
      "@atlas/shared": new URL("./shared/index.ts", import.meta.url).pathname,
    },
  },
  server: { port: 5173, proxy: { "/api": "http://localhost:4000" } },
}));
