import {blank,bookSchema,materialsSchema,type Book,type Materials} from "../shared/studio"
import {
  mapViewPatchSchema,
  fileLanguage,
  projectInputSchema,
  taskInputSchema,
  updateProfileSchema,
  nodeId,
  archNodeId,
  type MapNodeTuple,
  type MapEdgeTuple,
  type ProjectDto,
  type TaskDto,
  type TaskEventDto,
  type MapViewDto,
  type UserDto,
} from "@atlas/shared";

const uid = (n: number) =>
  "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const key = "atlas.preview.v1";
type State = {
 books?:Record<string,Book>; materials?:Record<string,Materials>;
  user: UserDto;
  projects: ProjectDto[];
  tasks: TaskDto[];
  events: Record<string, TaskEventDto[]>;
  views: Record<string, MapViewDto>;
};
export function local(
  method: string,
  path: string,
  body: unknown,
  state?: State,
  snapshot = __ATLAS_SNAPSHOT__,
) {
  const ownerProject = state?.projects.find((p) => p.id === path.split("/")[2]);
  const repo = ownerProject
    ? {
        fullName: ownerProject.source?.fullName || ownerProject.name,
        htmlUrl: "",
        branch: "main",
        commit: ownerProject.source?.headSha || null,
      }
    : {
        fullName: "Dimazubankov-sketch/Atlas",
        htmlUrl: "https://github.com/Dimazubankov-sketch/Atlas",
        branch: "main",
        commit: null,
      };
  const { tree, texts, model } = snapshot;
  const files = tree.map(({ path, kind,id:stableId }, i) => ({
    path,
    kind,
    id: stableId??uid(i + 10),
    size: kind === "file" ? new TextEncoder().encode(texts[path]).length : null,
    language: fileLanguage(path),
  }));
  const fileNode = (path?: string) => {
    const f = files.find((f) => f.path === path);
    return f ? nodeId("file", f.id) : null;
  };
  const docs = Object.keys(texts)
    .filter((p) => /\.md$/i.test(p))
    .map((path) => ({
      path,
      title: path,
      fileNode: fileNode(path),
      about: [],
      headings: [],
    }));
  function initial(now: string): State {
    const fileCount = Object.keys(texts).length;
    return {
      user: {
        id: uid(3),
        username: "atlas",
        displayName: "разработчик",
        createdAt: now,
        bio: "",
      },
      projects: [
        {
          id: uid(1),
          name: "Atlas",
          description: "Карта исходного кода Atlas на момент сборки",
          visibility: "public",
          createdAt: now,
          updatedAt: now,
          source: {
            ...repo,
            id: uid(2),
            kind: "github",
            repoId: 1510757884,
            description: "Снимок сборки",
            private: false,
            defaultBranch: "main",
            headSha: null,
            languages: {
              TypeScript: files.reduce((a, f) => a + (f.size || 0), 0),
            },
            topics: [],
            license: null,
            pushedAt: null,
            sizeKb: 0,
            status: "ready",
            error: null,
            fileCount,
            dirCount: files.length - fileCount,
            truncated: false,
            lastSyncedAt: null,
            updatedAt: now,
          },
        },
      ],
      tasks: [],
      events: {},
      views: {},
    };
  }

  function graph(p: ProjectDto, architecture: boolean) {
    const nodes: MapNodeTuple[] = [
        [
          nodeId("project", p.id),
          -1,
          "project",
          p.name,
          { description: p.description },
        ],
      ],
      edges: MapEdgeTuple[] = [];
    const sources = [];
    if (p.source) {
      const source = nodeId("source", p.source.id);
      nodes.push([source, 0, "source", repo.fullName, { state: "ok" }]);
      sources.push({
        ...repo,
        node: source,
        status: "ready",
        truncated: false,
      });
      const index = new Map<string, number>();
      if (architecture) {
        for (const n of model.nodes)
          index.set(
            n.id,
            nodes.push([
              archNodeId(n.id),
              index.get(n.parent || "") ?? 1,
              n.kind,
              n.name,
              { path: n.path, files: n.files, description: n.why },
            ]) - 1,
          );
        for (const e of model.edges)
          edges.push([
            index.get(e.from)!,
            index.get(e.to)!,
            e.kind,
            { w: e.weight, rollup: e.rollup, inferred:e.confidence==="inferred" },
          ]);
      } else
        for (const f of files) {
          const parts = f.path.split("/"),
            name = parts.pop()!;
          index.set(
            f.path,
            nodes.push([
              nodeId(f.kind, f.id),
              index.get(parts.join("/")) ?? 1,
              f.kind,
              name,
              { language: f.language ?? undefined, size: f.size ?? undefined },
            ]) - 1,
          );
        }
    }
    return {
      project: { id: p.id, name: p.name },
      sources,
      layer: architecture ? "architecture" : "files",
      nodes,
      edges,
    };
  }

  const now = new Date().toISOString(),
    u = new URL(path, "https://atlas.local"),
    q = u.searchParams;
  const [, group, id, part, item, op] = u.pathname.split("/");
  // The demo reads the bundled Atlas tree even if the guest copy was removed.
  if (!state && method === "GET" && u.pathname === "/showcase")
    return graph(initial(now).projects[0]!, q.get("layer") === "architecture");
  const data: State =
    state ?? JSON.parse(localStorage.getItem(key) || "null") ?? initial(now);
  const b = (
    part === "map" && item === "view"
      ? mapViewPatchSchema.parse(body)
      : (body ?? {})
  ) as Record<string, any>;
  function save<T>(value: T) {
    if (!state) localStorage.setItem(key, JSON.stringify(data));
    return value;
  }
  if (group === "me") {
    if (method === "PATCH")
      Object.assign(data.user, updateProfileSchema.parse(b));
    return save({ user: data.user });
  }
  if (group === "health")
    return { ok: true, preview: false, revision: "local" };
  if (group === "github")
    return {
      configured: false,
      account: null,
      installUrl: null,
      testMode: false,
    };
  if (group === "agents") return { tokens: [] };
  if (group === "tasks") {
    if (id === "assignable") return { agents: [] };
    if (!id && method === "GET")
      return {
        tasks: data.tasks.filter(
          (t) =>
            (!q.get("project") || t.project.id === q.get("project")) &&
            (!q.get("status") || t.status === q.get("status")),
        ),
      };
    let task = data.tasks.find((t) => t.id === id);
    if (!id || method === "PATCH") {
      const input = taskInputSchema.parse({
        ...b,
        project: task?.project.id ?? b.project,
      });
      const p = data.projects.find((p) => p.id === input.project)!;
      const nodes = input.nodes.map((key) => {
        const n = model.nodes.find((n) => archNodeId(n.id) === key);
        return { id: key, name: n?.name ?? "—", kind: n?.kind ?? "module" };
      });
      const changes = {
        ...input,
        project: { id: p.id, name: p.name },
        assignee: null,
        nodes,
        updatedAt: now,
      };
      if (task) Object.assign(task, changes);
      else {
        task = {
          ...changes,
          id: crypto.randomUUID(),
          number: Math.max(0, ...data.tasks.map((t) => t.number)) + 1,
          status: "created",
          git: {
            baseBranch: null,
            baseCommit: null,
            branch: null,
            headCommit: null,
            pr: null,
          },
          createdAt: now,
        };
        data.tasks.unshift(task);
        data.events[task.id] = [
          { actor: "owner", agent: null, type: "created", data: {}, at: now },
        ];
      }
      return save({ task });
    }
    if (!task) throw Error("Task missing");
    const events = data.events[task.id]!;
    if (part === "status") {
      events.push({
        actor: "owner",
        agent: null,
        type: "status",
        data: { from: task.status, ...b },
        at: now,
      });
      task.status = b.to;
      task.updatedAt = now;
    }
    const area = files.filter((f) =>
      task.paths.some((p) => f.path === p || f.path.startsWith(p + "/")),
    );
    return save({
      task,
      events,
      assignable: [],
      context: {
        nodes: task.nodes.map((n) => ({ ...n, uses: [], usedBy: [] })),
        files: area,
        filesTotal: area.length,
        docs: [],
      },
    });
  }
  if (group === "projects") {
    if (!id) {
      if (method === "GET") return { projects: data.projects };
      const project = {
        ...projectInputSchema.parse(b),
        id: crypto.randomUUID(),
        source: null,
        createdAt: now,
        updatedAt: now,
      };
      data.projects.unshift(project);
      return save({ project });
    }
    const p = data.projects.find((p) => p.id === id);
    if (!p) throw Error("Project missing");
    if (!part) {
      if (method === "DELETE") {
        if (p.name !== b.confirmName?.trim()) throw Error("Name mismatch");
        data.projects = data.projects.filter((v) => v !== p);
        data.tasks = data.tasks.filter((t) => {
          if (t.project.id !== id) return true;
          delete data.events[t.id];
          return false;
        });
        delete data.views[id];delete data.books?.[id];delete data.materials?.[id];
        return save({ ok: true });
      }
      if (method === "PATCH") {
        Object.assign(p, projectInputSchema.parse(b), { updatedAt: now });
        for (const t of data.tasks)
          if (t.project.id === id) t.project.name = p.name;
      }
      return save({ project: p });
    }
    if (part === "source" && method === "DELETE") {
      p.source = null;
      return save({ ok: true });
    }
    if(part==="book"){
      const books=data.books??={}
      const book=books[id]??blank
      if(method==="GET"&&item==="version")return {version:book.version}
      if(method==="GET")return {book,project:p,view:data.views[id]??{settings:{},nodes:{}}}
      if(method!=="POST"||b.version!==book.version)throw Error("Карта уже изменилась. Обнови страницу.")
      books[id]=bookSchema.parse({...b,version:book.version+1})
      return save({version:books[id].version})
    }
    if(part==="materials"){
      const materials=data.materials??={}
      if(method==="POST")materials[id]=materialsSchema.parse(b)
      return save(materials[id]??{guide:"",files:[]})
    }
    if (part === "map") {
      const view: MapViewDto = (data.views[id] ??= { settings: {}, nodes: {} });
      if (item === "view") {
        Object.assign(view.settings, b.settings);
        if (b.resetPositions)
          for (const n of Object.values(view.nodes)) {
            delete n.network;delete n.brain;delete n.dna;delete n.galaxy;delete n.x;
            delete n.y;
          }
        for (const k in b.nodes) {
          if (k in Object.prototype) continue;
          const patch = b.nodes[k];
          if (!patch) {
            delete view.nodes[k];
            continue;
          }
          const node = (view.nodes[k] ??= {}) as Record<string, unknown>;
          for (const field in patch)
            if (field in Object.prototype) continue;
            else if (patch[field] == null) delete node[field];
            else node[field] = patch[field];
        }
        return save({ view });
      }
      return { map: graph(p, q.get("layer") === "architecture"), view };
    }
    if (part === "files") {
      if (!item) return { files: p.source ? files : [] };
      const f = files.find((f) => f.id === item)!;
      if (op === "context") return { arch: null, docs };
      return { ...f, repo, text: texts[f.path] };
    }
    if (part === "docs") {
      const hits = p.source
        ? docs.filter((d) =>
            texts[d.path]!.toLowerCase().includes(
              (q.get("q") || "").toLowerCase(),
            ),
          )
        : [];
      return { docs: hits, total: hits.length, analysed: !!p.source };
    }
    if (part === "architecture") {
      const node = model.nodes.find((n) => n.id === op)!;
      const relations = model.edges
        .filter((e) => e.from === op || e.to === op)
        .map((e) => ({
          ...e,
          direction: e.from === op ? "out" : "in",
          other: model.nodes.find(
            (n) => n.id === (e.from === op ? e.to : e.from),
          ),
        }));
      return { node, repo, fileNode: fileNode(node.path), docs: [], relations };
    }
  }
  throw Error("Unavailable offline");
}
