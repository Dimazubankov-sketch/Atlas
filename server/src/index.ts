import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
const config = loadConfig();
const { db } = createDb(config.databaseUrl);
const app = await buildApp({ config, db, webDist: "../dist" });
await app.listen({ port: config.port, host: "127.0.0.1" });
