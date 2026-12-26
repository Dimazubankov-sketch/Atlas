import { sha1 } from "@noble/hashes/legacy.js";
import {
  bytesToHex,
  hexToBytes,
  concatBytes,
  utf8ToBytes as utf,
} from "@noble/hashes/utils.js";
import { extract } from "../server/src/analysis/extract.ts";
import { assemble } from "../server/src/analysis/assemble.ts";
import { strFromU8 } from "fflate";
export const hash = (b) => bytesToHex(sha1(b));
export const decode = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export function encode(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192)
    s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
const check = (x, msg) => {
  if (!x) throw Response.json({ message: msg }, { status: 409 });
};
export function inspect(files, id) {
  const tree = [],
    dirs = new Set(),
    texts = Object.create(null),
    facts = new Map(),
    index = new Map();
  function add(key, path) {
    for (const word of new Set(
      key
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .toLowerCase()
        .match(/[\p{L}0-9]{2,}/gu) || [],
    )) {
      if (!index.has(word)) index.set(word, []);
      index.get(word).push(path);
    }
  }
  for (const [path, b] of Object.entries(files)) {
    const bytes = decode(b);
    const text = bytes.includes(0) ? "" : strFromU8(bytes);
    tree.push({ path, kind: "file" });
    texts[path] = text;
    const parts = path.split("/");
    while (parts.pop() && parts.length) dirs.add(parts.join("/"));
    if (text) {
      facts.set(path, extract(path, text));
      add(text.slice(0, 64000), path);
    }
    add(path, path);
  }
  for (const path of dirs) tree.push({ path, kind: "dir" });
  tree.sort((a, b) => (a.path < b.path ? -1 : 1));
  return {
    model: assemble(id, tree, facts),
    tree,
    texts,
    index: Object.fromEntries(index),
  };
}
function terms(q) {
  return [
    ...new Set(
      q
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .toLowerCase()
        .match(/[\p{L}0-9]{2,}/gu) || [],
    ),
  ].slice(0, 16);
}
export function search(snapshot, query, prefix = "", limit = 10) {
  const raw = String(query).trim().slice(0, 256),
    q = raw.toLowerCase(),
    words = terms(raw);
  if (!q) return [];
  const dir = String(prefix || "")
    .replace(/^\.\//, "")
    .replace(/\/+$/, "");
  const scoped = (p) => !dir || p === dir || p.startsWith(dir + "/");
  const scores = new Map();
  for (const term of words) {
    if (!Object.hasOwn(snapshot.index, term)) continue;
    const list = snapshot.index[term];
    const weight = 1 + Math.log(1 + snapshot.tree.length / list.length);
    for (const path of new Set(list)) {
      if (!scoped(path)) continue;
      scores.set(
        path,
        (scores.get(path) || 0) +
          weight +
          (path.toLowerCase().includes(term) ? 3 : 0),
      );
    }
  }
  for (const path of Object.keys(snapshot.texts)) {
    const lower = path.toLowerCase();
    if (scoped(path) && (lower === q || lower.endsWith("/" + q)))
      scores.set(path, 1000);
  }
  // Inspect only the top index matches. Keep path-only results for files without text.
  return [...scores]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 32)
    .map(([path, rank]) => {
      const lines = snapshot.texts[path].split("\n");
      let index = 0,
        best = 0;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].toLowerCase();
        const score =
          (line.includes(q) ? 10 : 0) +
          words.reduce((s, w) => s + Number(line.includes(w)), 0);
        const bonus =
          score && /\b(function|class|const|interface|def|fn|type)\b/.test(line)
            ? 4
            : 0;
        if (score + bonus > best) {
          index = i;
          best = score + bonus;
        }
        if (best >= 14 + words.length) break;
      }
      const before = lines
        .slice(Math.max(0, index - 2), index)
        .join("\n")
        .slice(-140);
      const pos = Math.max(0, lines[index].toLowerCase().indexOf(q) - 80);
      return {
        path,
        score: rank + best,
        line: index + 1,
        fragment: [
          before,
          lines[index].slice(pos, pos + 360),
          ...lines.slice(index + 1, index + 4),
        ]
          .join("\n")
          .trim()
          .slice(0, 650),
      };
    })
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, limit);
}
export function taskContext(snapshot, args) {
  const budget = Math.min(
    8000,
    Math.max(512, Math.floor(Number(args.budget) || 2400)),
  );
  const hits = search(snapshot, args.query || "", args.path, 5);
  const data = { files: [], total: hits.length };
  for (const { path, line, fragment } of hits) {
    const room =
      budget - JSON.stringify(data).length - JSON.stringify(path).length - 68;
    if (room < 80) break;
    const row = {
      path,
      line,
      fragment: fragment.slice(0, Math.min(room, 520)),
    };
    data.files.push(row);
    while (JSON.stringify(data).length > budget && row.fragment.length)
      row.fragment = row.fragment.slice(0, -20);
  }
  return data;
}
// Git loose objects, exported via a fast-import stream using original parent order.
export function makeCommit(files, message, user, parents, stamp) {
  const oid = (kind, data) =>
    hash(concatBytes(utf(kind + " " + data.length + "\0"), data));
  const root = new Map();
  for (const [path, value] of Object.entries(files)) {
    let t = root;
    const parts = path.split("/"),
      name = parts.pop();
    for (const part of parts) {
      if (!t.has(part)) t.set(part, new Map());
      t = t.get(part);
      check(t instanceof Map, "Конфликт путей");
    }
    check(!t.has(name), "Конфликт путей");
    t.set(name, oid("blob", decode(value)));
  }
  function tree(t) {
    const rows = [...t]
      .map(([name, v]) => ({
        name,
        dir: v instanceof Map,
        v,
        key: bytesToHex(utf(name + (v instanceof Map ? "/" : ""))),
      }))
      .sort((a, b) => (a.key < b.key ? -1 : 1));
    return oid(
      "tree",
      concatBytes(
        ...rows.map(({ name, dir, v }) =>
          concatBytes(
            utf((dir ? "40000 " : "100644 ") + name + "\0"),
            hexToBytes(dir ? tree(v) : v),
          ),
        ),
      ),
    );
  }
  const author =
    user + " <" + user + "@atlas.local> " + Math.floor(stamp / 1000) + " +0000";
  const raw =
    "tree " +
    tree(root) +
    "\n" +
    parents.map((p) => "parent " + p + "\n").join("") +
    "author " +
    author +
    "\ncommitter " +
    author +
    "\n\n" +
    message +
    "\n";
  return { sha: oid("commit", utf(raw)), parents, author, message, stamp };
}
export async function repoAction(store, u, p, h, b) {
  const branch = b.branch || "main",
    tip = h.refs[branch];
  const read = async (sha) =>
    sha
      ? (await (await store.get("repos/" + p.id + "/" + sha)).json()).files
      : {};
  const name = /^[a-z0-9][a-z0-9_-]{0,47}$/i;
  check(
    name.test(branch) && !(branch in Object.prototype),
    "Недопустимая ветка",
  );
  if (b.action === "close") {
    const pr = h.prs.find((x) => x.id === b.id && !x.merged && !x.closed);
    check(pr && pr.tip === b.tip, "Обнови запрос на слияние");
    pr.closed = true;
  } else if (b.action === "branch") {
    check(h.refs.main && !tip, "Нужен первый коммит или другое имя");
    h.refs[branch] = h.refs.main;
  } else if (b.action === "pr") {
    check(
      branch !== "main" &&
        tip &&
        tip !== h.refs.main &&
        !h.prs.some((x) => x.branch === branch && !x.merged && !x.closed),
      "Нет новых изменений или запрос уже открыт",
    );
    const ancestors = new Set();
    const walk = (id, set) => {
      if (id && !set.has(id)) {
        set.add(id);
        h.log.find((c) => c.sha === id)?.parents.forEach((x) => walk(x, set));
      }
    };
    walk(tip, ancestors);
    const main = new Set();
    walk(h.refs.main, main);
    check(!main.has(tip), "Изменения уже в main");
    const base = h.log.find((c) => main.has(c.sha) && ancestors.has(c.sha)).sha;
    h.prs.unshift({
      id: crypto.randomUUID(),
      tip,
      branch,
      base,
      merged: false,
    });
  } else {
    let files = b.files,
      parents = tip ? [tip] : [],
      message = String(b.message || "")
        .trim()
        .slice(0, 250),
      pr;
    if (b.action === "merge") {
      pr = h.prs.find(
        (x) => x.id === b.id && !x.merged && !x.closed && x.tip === b.tip,
      );
      check(
        branch === "main" && pr && h.refs[pr.branch] === pr.tip,
        "Ветка изменилась, обнови запрос",
      );
      const [base, left, right] = await Promise.all([
        read(pr.base),
        read(tip),
        read(pr.tip),
      ]);
      files = { ...left };
      for (const k of new Set([...Object.keys(base), ...Object.keys(right)])) {
        if (base[k] === right[k]) continue;
        check(left[k] === base[k] || left[k] === right[k], "Конфликт в " + k);
        if (right[k] == null) delete files[k];
        else files[k] = right[k];
      }
      parents.push(pr.tip);
      message = "Merge " + pr.branch;
      pr.merged = true;
    } else {
      check(
        b.action === "commit" && message && (tip || null) === b.base,
        "Ветка изменилась. Проверь историю",
      );
      check(
        files &&
          typeof files === "object" &&
          !Array.isArray(files) &&
          Object.keys(files).length &&
          Object.keys(files).length <= 2500,
        "От 1 до 2500 файлов",
      );
      for (const [path, v] of Object.entries(files)) {
        check(
          path.length < 400 &&
            path.split("/").length < 32 &&
            !/[\\\x00-\x1f]/.test(path) &&
            path
              .split("/")
              .every(
                (x) =>
                  x &&
                  x !== "." &&
                  x !== ".." &&
                  !(x in Object.prototype) &&
                  !/^(\.git$|node_modules|\.env($|\.)|.*\.(pem|key)$)/i.test(x),
              ) &&
            typeof v === "string",
          "Проверь путь или секреты: " + path,
        );
      }
      check(
        JSON.stringify(files).length < 16000000,
        "Максимум 11 МБ на снимок",
      );
    }
    check(
      Object.keys(files).length <= 2500 &&
        JSON.stringify(files).length < 16000000,
      "Снимок превышает лимит",
    );
    const commit = makeCommit(
      files,
      message,
      u.user.username,
      parents,
      Date.now(),
    );
    const snapshot = inspect(files, p.id);
    // Old snapshots used ordinal IDs. Adopt those once, then carry each ID
    // forward by exact path and type so insertion cannot retarget a saved node.
    if (branch === "main") {
      const old = tip ? (await (await store.get("repos/" + p.id + "/" + tip)).json()).snapshot.tree : [];
      const ids = new Map(old.map((entry,i)=>[entry.kind+":"+entry.path,entry.id??("00000000-0000-4000-8000-"+String(i+10).padStart(12,"0"))]));
      for(const entry of snapshot.tree) entry.id=ids.get(entry.kind+":"+entry.path)??crypto.randomUUID();
    }
    await store.put(
      "repos/" + p.id + "/" + commit.sha,
      JSON.stringify({ files, snapshot }),
    );
    h.refs[branch] = commit.sha;
    h.log.unshift({ ...commit, branch, files: Object.keys(files).length });
    for (const r of h.prs)
      if (!r.merged && !r.closed && r.branch === branch) r.tip = commit.sha;
    p.updatedAt = new Date().toISOString();
    if (branch === "main")
      p.source = {
        id: p.id,
        kind: "atlas",
        fullName: u.user.username + "/" + p.name,
        branch: "main",
        headSha: commit.sha,
        status: "ready",
        fileCount: commit.files,
        dirCount: snapshot.tree.length - commit.files,
        updatedAt: p.updatedAt,
        lastSyncedAt: p.updatedAt,
        languages: {},
        topics: [],
        truncated: false,
      };
  }
  return h;
}
export async function exportGit(store, id, h) {
  const parts = [],
    marks = new Map();
  for (const [i, c] of [...h.log].reverse().entries()) {
    const mark = ":" + (i + 1),
      ref = "refs/heads/" + c.branch;
    marks.set(c.sha, mark);
    const message = utf(c.message + "\n");
    parts.push(
      utf(
        "commit " +
          ref +
          "\nmark " +
          mark +
          "\ncommitter " +
          c.author +
          "\ndata " +
          message.length +
          "\n",
      ),
      message,
      utf("\n"),
    );
    c.parents.forEach((sha, j) =>
      parts.push(utf((j ? "merge " : "from ") + marks.get(sha) + "\n")),
    );
    parts.push(utf("deleteall\n"));
    const { files } = await (
      await store.get("repos/" + id + "/" + c.sha)
    ).json();
    for (const [path, b] of Object.entries(files)) {
      const bytes = decode(b);
      parts.push(
        utf(
          "M 100644 inline " +
            JSON.stringify(path) +
            "\ndata " +
            bytes.length +
            "\n",
        ),
        bytes,
        utf("\n"),
      );
    }
    parts.push(utf("\n"));
  }
  for (const [branch, sha] of Object.entries(h.refs))
    parts.push(
      utf("reset refs/heads/" + branch + "\nfrom " + marks.get(sha) + "\n\n"),
    );
  return new Response(concatBytes(...parts), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": 'attachment; filename="atlas.gitstream"',
      "cache-control": "no-store",
    },
  });
}
