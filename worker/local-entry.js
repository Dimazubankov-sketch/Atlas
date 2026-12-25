import { createInterface } from "node:readline";
import { readFileSync } from "node:fs";
import { rpc } from "./mcp.js";
const { snapshot, revision } = JSON.parse(
  readFileSync(process.argv[2], "utf8"),
);
for await (const line of createInterface({ input: process.stdin })) {
  try {
    const reply = rpc(JSON.parse(line), snapshot, revision);
    if (reply) console.log(JSON.stringify(reply));
  } catch {
    console.log(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      }),
    );
  }
}
