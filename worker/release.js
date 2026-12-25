import { decode } from "./git.js";
const types = {
  html: "text/html; charset=utf-8",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  ico: "image/x-icon",
  woff2: "font/woff2",
  svg: "image/svg+xml",
};
const type = (path) =>
  Object.hasOwn(types, path.split(".").pop())
    ? types[path.split(".").pop()]
    : null;
function fail(message) {
  throw Response.json({ message }, { status: 409 });
}
export async function release(store, h, p, body) {
  const start = Date.now(),
    month = new Date(start).toISOString().slice(0, 7);
  h.usage ??= {};
  const used = h.usage[month] || 0;
  const limit = p.visibility === "private" ? 120000000 : null;
  if (body) {
    if (body.action === "stop") h.live = null;
    else if (body.action === "domain") {
      const domain = String(body.domain).trim().toLowerCase();
      if (
        domain &&
        !/^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(
          domain,
        )
      )
        fail("Введи домен без https:// и пути");
      h.domain = domain;
    } else if (body.action === "rollback") {
      const previous = h.releases.find((r) => r.id === body.id);
      if (!previous) fail("Версия не найдена");
      h.live = previous.id;
    } else if (body.action === "publish") {
      if (limit && used >= limit) fail("Лимит исчерпан");
      const sha = h.refs.main;
      if (!sha || body.sha !== sha) fail("Обнови страницу и проверь main");
      const { files } = await (
        await store.get("repos/" + p.id + "/" + sha)
      ).json();
      const dir = ["dist/", "build/", "out/", ""].find(
        (prefix) => files[prefix + "index.html"],
      );
      if (dir === undefined) fail("Нужна статическая сборка с index.html");
      const output = Object.create(null);
      for (const [path, bytes] of Object.entries(files)) {
        if (!path.startsWith(dir) || !type(path)) continue;
        const k = path.slice(dir.length);
        if (
          !dir &&
          k !== "index.html" &&
          !/^(assets|images|fonts|css|js)\//.test(k) &&
          k.includes("/")
        )
          continue;
        output[k] = bytes;
      }
      if (
        /<script[^>]+src=["'][^"']*\.[jt]sx?["']/i.test(
          new TextDecoder().decode(decode(output["index.html"])),
        ) &&
        Object.keys(output).every((k) => !k.endsWith(".js"))
      )
        fail("Загрузи готовую сборку с JavaScript");
      const id = crypto.randomUUID();
      await store.put("releases/" + p.id + "/" + id, JSON.stringify(output));
      const ms = Math.max(1, Date.now() - start);
      if (limit && used + ms > limit) fail("Недостаточно минут");
      if (limit) h.usage[month] = used + ms;
      h.releases.unshift({
        id,
        sha,
        stamp: start,
        ms,
        dir: dir || "/",
        count: Object.keys(output).length,
      });
      h.live = id;
    } else fail("Неизвестное действие");
  }
  return {
    domain: h.domain,
    main: h.refs.main,
    live: h.live,
    releases: h.releases,
    used: h.usage[month] || 0,
    limit,
  };
}
export async function serve(req, store) {
  const [, , id, ...parts] = new URL(req.url).pathname.split("/");
  const s = await (await store.get("workspace-v1.json"))?.json();
  const owner = s?.members.find((u) => u.projects.some((p) => p.id === id));
  const p = owner?.projects.find((p) => p.id === id);
  const session = req.headers
    .get("cookie")
    ?.match(/(?:^|; *)atlas_session=([a-f0-9-]{36})/)?.[1];
  if (
    !p ||
    (p.visibility !== "public" &&
      !s.sessions.some(
        (t) =>
          t.key === session && t.exp > Date.now() && t.uid === owner.user.id,
      ))
  )
    return new Response("404", { status: 404 });
  const live = owner.repos?.[id]?.live;
  const path = decodeURIComponent(parts.join("/")) || "index.html";
  const assets =
    live && (await (await store.get("releases/" + id + "/" + live))?.json());
  if (!assets || !Object.hasOwn(assets, path) || !type(path))
    return new Response("404", { status: 404 });
  return new Response(decode(assets[path]), {
    headers: {
      "Content-Type": type(path),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'self'; style-src 'unsafe-inline' 'self'; img-src 'self' data:; font-src 'self' data:; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'self'",
    },
  });
}

// Only the selected build is exported. No history, credentials or source archives.
export async function vps(store, p, h) {
  if (!h.domain || !h.live) fail("Нужны адрес и активная версия");
  const files = await (
    await store.get("releases/" + p.id + "/" + h.live)
  ).json();
  const out = Object.create(null);
  for (const [name, value] of Object.entries(files))
    out["site/" + name] = value;
  out.Caddyfile = btoa(
    h.domain +
      " {\n  root * /srv\n  encode zstd gzip\n  file_server\n  header X-Content-Type-Options nosniff\n}\n",
  );
  out["compose.yaml"] = btoa(
    'services:\n  web:\n    image: caddy:2-alpine\n    restart: unless-stopped\n    ports:\n      - "80:80"\n      - "443:443"\n    volumes:\n      - ./site:/srv:ro\n      - ./Caddyfile:/etc/caddy/Caddyfile:ro\n      - certificates:/data\nvolumes:\n  certificates:\n',
  );
  return out;
}
