import fs from "node:fs";
import { build } from "esbuild";
await build({
  entryPoints: ["worker/local-entry.js"],
  platform: "node",
  bundle: true,
  format: "esm",
  target: "node20",
  outfile: "dist/atlas-mcp.mjs",
});
const assets = {};
for (const f of fs.readdirSync("dist", { recursive: true }))
  if (
    fs.statSync("dist/" + f).isFile() &&
    !f.startsWith("server/") &&
    !f.startsWith(".openai/")
  )
    assets["/" + f] = fs.readFileSync("dist/" + f).toString("base64");
await build({
  entryPoints: ["worker/index.js"],
  bundle: true,
  alias: { "node:crypto": "./worker/crypto.js" },
  format: "esm",
  target: "es2022",
  outfile: "dist/server/index.js",
  minify: true,
  define: { __ATLAS_SNAPSHOT__: "null" },
  banner: { js: "const assets=" + JSON.stringify(assets) + ";" },
});
