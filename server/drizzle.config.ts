import {defineConfig} from "drizzle-kit";
if(!process.env.DATABASE_URL) throw Error("DATABASE_URL required");
export default defineConfig({dialect:"postgresql",schema:"./src/db/schema.ts",dbCredentials:{url:process.env.DATABASE_URL}});
