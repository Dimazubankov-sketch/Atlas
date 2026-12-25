import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import {
  agentTokenCreateSchema,
  TASK_STATUSES,
  taskInputSchema,
  taskPatchSchema,
  taskStatusSchema,
  deleteProjectSchema,
  ErrorCode,
  MAP_LAYERS,
  linkSourceSchema,
  mapViewPatchSchema,
  projectInputSchema,
  updateProfileSchema,
} from "@atlas/shared";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { sql, eq } from "drizzle-orm";
import { z, ZodError } from "zod";
import type { Config } from "./config.js";
import type { Db } from "./db/client.js";
import { users, securityEvents } from "./db/schema.js";
import { GithubAccounts } from "./github/accounts.js";
import { AppError, fail, unauthorized } from "./lib/errors.js";
import { AgentService } from "./agents/service.js";
import { McpServer } from "./agents/mcp.js";
import { TaskGit } from "./tasks/git.js";
import { TaskService } from "./tasks/service.js";
import { AnalysisService } from "./analysis/service.js";
import { MapService } from "./map.js";
import { ProjectService } from "./projects.js";
const GH_STATE = "atlas_gh_state";
/** Where GitHub sends the browser back when the connection was not started from a project. */
const INTEGRATIONS = "/settings/integrations";

/** What the access log records about a request: no query string (the GitHub callback carries a one-time code). */
export const logRequest = (req: {
  method: string;
  url: string;
  id: string;
}) => ({ method: req.method, url: req.url.split("?")[0], reqId: req.id });

export interface AppDeps {
  config: Config;
  db: Db;
  /** Requests per minute per IP on auth endpoints. */
  authRateMax?: number;
  /** Requests per minute per IP on everything (tests of one file share an address and raise it). */
  rateMax?: number;
  /** Built web app to serve (production). */
  webDist?: string;
}

export async function buildApp({
  config,
  db,
  authRateMax = 10,
  rateMax = 300,
  webDist,
}: AppDeps) {
  const app = Fastify({
    trustProxy: config.trustProxy,
    logger:
      config.env === "test"
        ? false
        : {
            // Session cookies never reach the logs.
            redact: [
              "req.headers.authorization",
              "req.headers.cookie",
              'res.headers["set-cookie"]',
            ],
            // No query strings in the log: the GitHub callback carries a one-time code there.
            serializers: { req: logRequest },
            ...(config.env === "development"
              ? { transport: { target: "pino-pretty" } }
              : {}),
          },
  });
  const github = config.github ? new GithubAccounts(db, config.github) : null;
  const analysisSvc = new AnalysisService(db);
  const projectsSvc = new ProjectService(db, github, analysisSvc);
  const mapSvc = new MapService(db, projectsSvc, analysisSvc);
  const agentsSvc = new AgentService(db);
  const tasksSvc = new TaskService(db, analysisSvc);
  const taskGit = new TaskGit(db, github, tasksSvc);
  const mcp = new McpServer(
    db,
    projectsSvc,
    analysisSvc,
    (t, tool, p, e) => agentsSvc.log(t, tool, p, e),
    tasksSvc,
    taskGit,
  );

  await app.register(helmet);
  await app.register(cookie);
  // shortcut: in-memory counters, one server process; move to a Redis store before running several instances.
  await app.register(rateLimit, { max: rateMax, timeWindow: "1 minute" });
  const strict = {
    config: { rateLimit: { max: authRateMax, timeWindow: "1 minute" } },
  };

  app.setErrorHandler((err: unknown, _req, reply) => {
    const e = err as { statusCode?: number; validation?: unknown };
    if (err instanceof AppError) {
      return reply
        .status(err.status)
        .send({
          error: { code: err.code, message: err.message, details: err.details },
        });
    }
    if (err instanceof ZodError) {
      const fields = [...new Set(err.issues.map((i) => i.path.join(".")))];
      return reply
        .status(400)
        .send({
          error: {
            code: ErrorCode.Validation,
            message: "Invalid input.",
            details: { fields },
          },
        });
    }
    if (e.statusCode === 429) {
      return reply
        .status(429)
        .send({
          error: {
            code: ErrorCode.RateLimited,
            message: "Too many requests. Try again later.",
          },
        });
    }
    if (e.statusCode && e.statusCode < 500) {
      return reply
        .status(e.statusCode)
        .send({
          error: { code: ErrorCode.Validation, message: "Bad request." },
        });
    }
    app.log.error({ err }, "unhandled error");
    // Internals stay in the log, not in the response.
    return reply
      .status(500)
      .send({
        error: { code: ErrorCode.Internal, message: "Something went wrong." },
      });
  });

  // CSRF: every state-changing request must come from our own origin.
  app.addHook("onRequest", async (req) => {
    if (
      req.method === "GET" ||
      req.method === "HEAD" ||
      req.method === "OPTIONS"
    )
      return;
    // MCP: agents are not browsers and send no Origin; it never reads the session cookie (a bearer token only).
    // A browser page of another site is still refused (DNS rebinding, MCP transport security).
    if (
      req.url.split("?")[0] === "/api/mcp" &&
      (req.headers.origin === undefined ||
        req.headers.origin === config.appOrigin)
    )
      return;
    if (req.headers.origin !== config.appOrigin)
      throw fail(ErrorCode.BadOrigin, 403, "Cross-site request rejected.");
  });

  // A closed preview is never for search engines, whatever stands in front of it.
  if (config.preview)
    app.addHook(
      "onSend",
      async (_req, reply) =>
        void reply.header("X-Robots-Tag", "noindex, nofollow"),
    );

  // Liveness and readiness: 200 only when the API runs and PostgreSQL answers. `revision` lets a release be confirmed.
  app.get("/api/health", async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    await db.execute(sql`select 1`);
    return { ok: true, revision: config.revision, preview: config.preview };
  });

  const client = (req: FastifyRequest) => ({
    ip: req.ip ?? null,
    userAgent: req.headers["user-agent"]?.slice(0, 300) ?? null,
  });

  // One operator. Protect all routes, including static assets, except MCP (own bearer authentication).
  const expectedAuth = Buffer.from(
    "Basic " + Buffer.from("atlas:" + config.ownerKey).toString("base64"),
  );
  app.addHook("onRequest", async (req, reply) => {
    if (req.routeOptions.url === "/api/mcp") return;
    const incoming = Buffer.from(req.headers.authorization ?? "");
    if (
      incoming.length !== expectedAuth.length ||
      !timingSafeEqual(incoming, expectedAuth)
    ) {
      return reply
        .header("WWW-Authenticate", 'Basic realm="Atlas"')
        .code(401)
        .send({ error: { code: ErrorCode.Unauthorized } });
    }
  });
  await db
    .insert(users)
    .values({ username: "atlas", displayName: "Atlas" })
    .onConflictDoNothing();
  const owner = eq(users.username, "atlas");
  async function me(_req: FastifyRequest) {
    const user = await db.query.users.findFirst({ where: owner });
    if (!user) throw unauthorized();
    return { user };
  }
  app.get("/api/me", me);
  app.patch("/api/me", async (req) => {
    await db
      .update(users)
      .set(updateProfileSchema.parse(req.body))
      .where(owner);
    return me(req);
  });
  // ── Projects ──
  const projectId = (req: FastifyRequest) =>
    z.object({ id: z.uuid() }).parse(req.params).id;

  app.get("/api/projects", async (req) => ({
    projects: await projectsSvc.list((await me(req)).user.id),
  }));

  app.post("/api/projects", async (req, reply) => {
    const { user } = await me(req);
    return reply
      .status(201)
      .send({
        project: await projectsSvc.create(
          user.id,
          projectInputSchema.parse(req.body),
        ),
      });
  });

  app.get("/api/projects/:id", async (req) => ({
    project: await projectsSvc.get((await me(req)).user.id, projectId(req)),
  }));

  app.patch("/api/projects/:id", async (req) => {
    const { user } = await me(req);
    return {
      project: await projectsSvc.update(
        user.id,
        projectId(req),
        projectInputSchema.parse(req.body),
      ),
    };
  });

  app.delete("/api/projects/:id", async (req) => {
    const s = await me(req);
    const { confirmName } = deleteProjectSchema.parse(req.body);
    await projectsSvc.get(s.user.id, projectId(req));
    const user = s.user;
    await projectsSvc.remove(user.id, projectId(req), confirmName);
    return { ok: true };
  });

  app.post("/api/projects/:id/source", strict, async (req, reply) => {
    const { user } = await me(req);
    const { repoId, branch } = linkSourceSchema.parse(req.body);
    const { source } = await projectsSvc.linkRepo(
      user.id,
      projectId(req),
      repoId,
      branch,
    );
    return reply.status(202).send({ source });
  });

  app.delete("/api/projects/:id/source", async (req) => {
    await projectsSvc.unlink((await me(req)).user.id, projectId(req));
    return { ok: true };
  });

  app.post("/api/projects/:id/sync", strict, async (req, reply) => {
    await projectsSvc.sync((await me(req)).user.id, projectId(req));
    return reply.status(202).send({ ok: true });
  });

  app.get("/api/projects/:id/files", async (req) => ({
    files: await projectsSvc.files((await me(req)).user.id, projectId(req)),
  }));
  // Stage 5: one file's contents for reading in Atlas. Addressed by id: paths stay out of URLs and access logs.
  app.get("/api/projects/:id/files/:file/content", async (req, reply) => {
    const { user } = await me(req);
    const file = z.object({ file: z.uuid() }).parse(req.params).file;
    // Private code: kept by no cache on the way and not by the browser either.
    reply.header("Cache-Control", "no-store");
    return projectsSvc.fileContent(user.id, projectId(req), file);
  });
  app.get("/api/projects/:id/graph", async (req) =>
    projectsSvc.graph((await me(req)).user.id, projectId(req)),
  );

  // ── The project map (stage 3): the model from real data, and the person's own view of it ──
  app.get("/api/projects/:id/map", async (req) => {
    const layer = z
      .object({ layer: z.enum(MAP_LAYERS).default("files") })
      .parse(req.query).layer;
    return mapSvc.get((await me(req)).user.id, projectId(req), layer);
  });
  // One architecture node with its relations and the places in the code that show them (stage 4).
  app.get("/api/projects/:id/architecture/nodes/:node", async (req) => {
    const { user } = await me(req);
    const node = z.object({ node: z.uuid() }).parse(req.params).node;
    const p = await projectsSvc.own(user.id, projectId(req));
    return analysisSvc.node(p.id, node);
  });
  // The project's documents, or those matching the words (stage 5: titles, sections and paths; no text is stored).
  app.get("/api/projects/:id/docs", async (req) => {
    const { user } = await me(req);
    const q =
      z.object({ q: z.string().max(200).optional() }).parse(req.query).q ?? "";
    const p = await projectsSvc.own(user.id, projectId(req));
    return analysisSvc.docs(p.id, q);
  });
  // A file or folder: the part of the architecture that holds it and the documents near it.
  app.get("/api/projects/:id/files/:file/context", async (req) => {
    const { user } = await me(req);
    const file = z.object({ file: z.uuid() }).parse(req.params).file;
    const p = await projectsSvc.own(user.id, projectId(req));
    return analysisSvc.fileContext(p.id, file);
  });
  // ── Tasks (stage 7): only the owner of the project; every check is here, not in the interface ──
  const taskId = (req: FastifyRequest) =>
    z.object({ task: z.uuid() }).parse(req.params).task;
  app.get("/api/tasks", async (req) => {
    const { user } = await me(req);
    const q = z
      .object({
        project: z.uuid().optional(),
        status: z.enum(TASK_STATUSES).optional(),
      })
      .parse(req.query);
    return { tasks: await tasksSvc.list(user.id, q) };
  });
  app.post("/api/tasks", async (req, reply) => {
    const { user } = await me(req);
    reply.status(201);
    return {
      task: await tasksSvc.create(user.id, taskInputSchema.parse(req.body)),
    };
  });
  // Agent keys of this person that may be given tasks in a project (a key with the task right there).
  app.get("/api/tasks/assignable", async (req) => {
    const { user } = await me(req);
    const { project } = z.object({ project: z.uuid() }).parse(req.query);
    await projectsSvc.own(user.id, project);
    return { agents: await tasksSvc.assignable(user.id, project) };
  });
  app.get("/api/tasks/:task", async (req) =>
    tasksSvc.detail((await me(req)).user.id, taskId(req)),
  );
  app.patch("/api/tasks/:task", async (req) => ({
    task: await tasksSvc.update(
      (await me(req)).user.id,
      taskId(req),
      taskPatchSchema.parse(req.body),
    ),
  }));
  app.post("/api/tasks/:task/status", async (req) => {
    const { user } = await me(req);
    const { to, comment } = taskStatusSchema.parse(req.body);
    const t = await tasksSvc.own(user.id, taskId(req));
    await tasksSvc.move({ kind: "owner", userId: user.id }, t, to, comment);
    return tasksSvc.detail(user.id, t.id);
  });

  // Git of a task: what changed, the checks, the pull request (opened only by the owner, with owner credentials).
  app.get("/api/tasks/:task/diff", async (req, reply) => {
    const { user } = await me(req);
    reply.header("Cache-Control", "no-store");
    return taskGit.diff(user.id, await tasksSvc.own(user.id, taskId(req)));
  });
  app.get("/api/tasks/:task/git", async (req) => {
    const { user } = await me(req);
    return taskGit.state(user.id, await tasksSvc.own(user.id, taskId(req)));
  });
  app.post("/api/tasks/:task/pull-request", strict, async (req) => {
    const s = await me(req);
    const t = await tasksSvc.own(s.user.id, taskId(req));
    await taskGit.pullRequest(s.user.id, t);
    return tasksSvc.detail(s.user.id, t.id);
  });

  // ── Agents (stage 6): tokens for MCP clients, read-only, limited to the projects their owner chose ──
  app.get("/api/agents", async (req) => ({
    tokens: await agentsSvc.list((await me(req)).user.id),
  }));
  app.post("/api/agents", strict, async (req, reply) => {
    const s = await me(req);
    const input = agentTokenCreateSchema.parse(req.body);
    const created = await agentsSvc.create(s.user.id, input);
    await db
      .insert(securityEvents)
      .values({
        type: "agent_token_created",
        userId: s.user.id,
        ...client(req),
      });
    reply.header("Cache-Control", "no-store");
    return created;
  });
  app.delete("/api/agents/:token", async (req) => {
    const s = await me(req);
    const token = z.object({ token: z.uuid() }).parse(req.params).token;
    await agentsSvc.revoke(s.user.id, token);
    await db
      .insert(securityEvents)
      .values({
        type: "agent_token_revoked",
        userId: s.user.id,
        ...client(req),
      });
    return { ok: true };
  });
  app.get("/api/agents/:token/events", async (req) => {
    const { user } = await me(req);
    return {
      events: await agentsSvc.events(
        user.id,
        z.object({ token: z.uuid() }).parse(req.params).token,
      ),
    };
  });

  // The MCP endpoint: JSON-RPC over POST (Streamable HTTP without sessions or server-sent events).
  const mcpLimit = {
    config: {
      rateLimit: {
        max: 240,
        timeWindow: "1 minute",
        keyGenerator: (req: FastifyRequest) =>
          `mcp:${req.headers.authorization?.slice(-16) ?? req.ip}`,
      },
    },
  };
  app.post("/api/mcp", mcpLimit, async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const agent = await agentsSvc.authenticate(req.headers.authorization);
    if (!agent) {
      reply.header(
        "WWW-Authenticate",
        'Bearer realm="atlas", error="invalid_token"',
      );
      return reply
        .status(401)
        .send({
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32001,
            message: "A valid Atlas agent token is required.",
          },
        });
    }
    const out = await mcp.handle(agent, req.body);
    if (out === null) return reply.status(202).send();
    return out;
  });
  app.get("/api/mcp", async (_req, reply) =>
    reply.status(405).header("Allow", "POST").send(),
  );
  app.delete("/api/mcp", async (_req, reply) =>
    reply.status(405).header("Allow", "POST").send(),
  );

  app.patch("/api/projects/:id/map/view", async (req) => ({
    view: await mapSvc.save(
      (await me(req)).user.id,
      projectId(req),
      mapViewPatchSchema.parse(req.body),
    ),
  }));

  // ── GitHub ──
  const redirectUri = `${config.appOrigin}/api/github/callback`;
  const ghEvent = (type: string, userId: string, req: FastifyRequest) =>
    db.insert(securityEvents).values({ type, userId, ...client(req) });

  app.get("/api/github/status", async (req) => {
    const { user } = await me(req);
    const account = github ? await github.find(user.id) : null;
    return {
      configured: !!github,
      testMode: github?.config.testMode ?? false,
      account: account ? GithubAccounts.toDto(account) : null,
      installUrl: github?.installUrl ?? null,
    };
  });

  /** Starts the GitHub authorisation. A full-page navigation, so errors come back as /settings/integrations?error=… */
  app.get("/api/github/connect", async (req, reply) => {
    await me(req);
    if (!github)
      return reply.redirect(
        `${INTEGRATIONS}?error=${ErrorCode.GithubNotConfigured}`,
      );
    const q = z
      .object({
        project: z.uuid().optional(),
        popup: z.literal("1").optional(),
      })
      .parse(req.query);
    const back = q.project ?? "";
    const state = randomBytes(24).toString("base64url");
    reply.setCookie(GH_STATE, `${state}.${back}.${q.popup ?? ""}`, {
      httpOnly: true,
      sameSite: "lax",
      secure: config.secureCookies,
      path: "/api/github",
      maxAge: 600,
    });
    return reply.redirect(github.client.authorizeUrl(state, redirectUri));
  });

  app.get("/api/github/callback", async (req, reply) => {
    const q = z
      .object({
        code: z.string().max(200).optional(),
        state: z.string().max(100).optional(),
        error: z.string().max(100).optional(),
      })
      .parse(req.query);
    const [expected, back, popup] = (req.cookies[GH_STATE] ?? "").split(".");
    reply.clearCookie(GH_STATE, { path: "/api/github" });
    const done = (params: string) =>
      reply.redirect(
        popup
          ? `/github-popup?${params}`
          : back
            ? `/projects/${back}/import?${params}`
            : `${INTEGRATIONS}?${params}`,
      );
    const session = await me(req);
    if (!session) return reply.redirect("/");
    if (!github) return done(`error=${ErrorCode.GithubNotConfigured}`);
    if (q.error) return done(`error=${ErrorCode.GithubCancelled}`);
    // The state ties the answer to the browser that started the authorisation (no login CSRF into another account).
    const a = Buffer.from(q.state ?? "");
    const b = Buffer.from(expected ?? "");
    if (!q.code || !expected || a.length !== b.length || !timingSafeEqual(a, b))
      return done(`error=${ErrorCode.GithubState}`);
    try {
      await github.connect(session.user.id, q.code, redirectUri);
    } catch (err) {
      return done(
        `error=${err instanceof AppError ? err.code : ErrorCode.Internal}`,
      );
    }
    await ghEvent("github_connected", session.user.id, req);
    const acc = await github.find(session.user.id);
    return done("connected=1");
  });

  app.get("/api/github/repos", async (req) => {
    const { user } = await me(req);
    if (!github)
      throw fail(
        ErrorCode.GithubNotConfigured,
        503,
        "GitHub is not configured on this server.",
      );
    return github.repos(user.id);
  });

  app.delete("/api/github", async (req) => {
    const s = await me(req);
    const user = s.user;
    if (!github) return { ok: true, revokedAtGithub: true };
    const acc = await github.find(user.id);
    if (!acc) return { ok: true, revokedAtGithub: true };
    const r = await github.disconnect(user.id);
    await ghEvent("github_disconnected", user.id, req);
    return { ok: true, ...r };
  });

  if (webDist && existsSync(webDist)) {
    await app.register(fastifyStatic, { root: path.resolve(webDist) });
    app.setNotFoundHandler((req, reply) =>
      req.method === "GET" && !req.url.startsWith("/api/")
        ? reply.sendFile("index.html")
        : reply
            .status(404)
            .send({
              error: { code: ErrorCode.NotFound, message: "Not found." },
            }),
    );
  } else {
    app.setNotFoundHandler((_req, reply) =>
      reply
        .status(404)
        .send({ error: { code: ErrorCode.NotFound, message: "Not found." } }),
    );
  }

  return app;
}
