import { useEffect, useMemo, useState, useRef } from "react";
import { Link, useParams, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  RiAddLine,
  RiCheckLine,
  RiCloseLine,
  RiArrowGoBackLine,
  RiArrowGoForwardLine,
  RiDeleteBinLine,
} from "@remixicon/react";
import type {
  MapDto,
  MapViewDto,
  MapViewPatch,
  ProjectDto,
} from "@atlas/shared";
import { api } from "../api";
import { account } from "../cloud";
import { Button } from "../ui";
import {
  bookSchema,
  type Book,
  type Note,
  type Scene,
} from "../../shared/studio";
import type { MapViewProps } from "./map-view";
import { Spatial } from "./spatial";

export function CreateBook() {
  const go = useNavigate(),
    qc = useQueryClient();
  const [busy, set] = useState(false),
    [error, fail] = useState("");
  return (
    <form
      className="grid gap-5 max-w-md mx-auto mt-10"
      onSubmit={async (e) => {
        e.preventDefault();
        const name =
          String(new FormData(e.currentTarget).get("title")).trim() ||
          "Без названия";
        set(true);
        try {
          const { project } = await api<{ project: ProjectDto }>(
            "POST",
            "/projects",
            { name, visibility: "private" },
          );
          qc.invalidateQueries({ queryKey: ["projects"] });
          go("/projects/" + project.id + "/book", { replace: true });
        } catch {
          fail("Не удалось создать карту. Проверь название.");
          set(false);
        }
      }}
    >
      <h1 className="text-2xl font-bold">Пустая карта</h1>
      <input
        autoFocus
        className="rounded-2xl border border-line p-4"
        name="title"
        placeholder="Название блокнота"
        maxLength={64}
      />
      <p className="text-sm text-muted">
        Записи видны только тебе
        {account
          ? " и агентам с разрешением на блокнот."
          : " в этом браузере. Для доступа с других устройств сначала войди в Atlas."}
      </p>
      {error}
      <Button disabled={busy}>Создать карту</Button>
    </form>
  );
}
type Data = { project: ProjectDto; book: Book; view: MapViewDto };
export function Studio(props: { map?: MapViewProps }) {
  const { id } = useParams();
  const q = useQuery({
    queryKey: ["studio", id],
    queryFn: () => api<Data>("GET", "/projects/" + id + "/book"),
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  if (!q.data)
    return (
      <p className="p-5">
        {q.isError ? "Карта недоступна" : "Открываем карту…"}
      </p>
    );
  return <Session key={id} data={q.data} map={props.map} />;
}
export function graph(project: ProjectDto, notes: Note[]): MapDto {
  const index = new Map(notes.map((n, i) => [n.id, i]));
  const edges: MapDto["edges"] = [],
    seen = new Set<string>();
  notes.forEach((n, i) =>
    n.links.forEach((id) => {
      const j = index.get(id),
        key = [id, n.id].sort().join("/");
      if (j !== undefined && !seen.has(key)) {
        seen.add(key);
        edges.push([i, j, "network"]);
      }
    }),
  );
  return {
    project: { id: project.id, name: project.name },
    sources: [],
    nodes: notes.map((n) => [n.id, -1, "doc", n.title]),
    edges,
  };
}
type Action = { undo: () => void; redo: () => void };
function Session({ map, data }: { map?: MapViewProps; data: Data }) {
  const { project } = data,
    path = "/projects/" + project.id,
    layer = map ? (map.dto.layer ?? "files") : "book";
  const [book, set] = useState(data.book),
    [edit, open] = useState<Note>(),
    [error, fail] = useState(""),
    [pending, count] = useState(0);
  const version = useRef(book.version),
    queue = useRef(Promise.resolve()),
    view = useRef(structuredClone(map?.view ?? data.view)),
    [epoch, restart] = useState(0);
  const past = useRef<Action[]>([]).current,
    future = useRef<Action[]>([]).current,
    [, draw] = useState(0);
  function record(a: Action) {
    past.push(a);
    future.length = 0;
    draw((x) => x + 1);
  }
  function step(back: boolean) {
    const a = (back ? past : future).pop();
    if (a) {
      (back ? future : past).push(a);
      if (back) a.undo();
      else a.redo();
      draw((x) => x + 1);
    }
  }
  function write(fn: () => Promise<void>) {
    count((x) => x + 1);
    queue.current = queue.current
      .then(fn)
      .catch(() =>
        fail(
          "Не сохранено. Проверь подключение, размер или версию карты. Скопируй важные записи перед выходом.",
        ),
      )
      .finally(() => count((x) => x - 1));
  }
  function apply(b: Book) {
    set(b);
    write(async () => {
      version.current = (
        await api<{ version: number }>("POST", path + "/book", {
          ...b,
          version: version.current,
        })
      ).version;
    });
  }
  function change(next: Book) {
    if (!bookSchema.safeParse(next).success) {
      fail("Проверь связи и размер блокнота (до 900 КБ).");
      return;
    }
    record({ undo: () => apply(book), redo: () => apply(next) });
    apply(next);
    open(undefined);
  }
  function patch(p: MapViewPatch, refresh = true) {
    const nodes = view.current.nodes;
    for (const [id, v] of Object.entries(p.nodes ?? {})) {
      if (!v) {
        delete nodes[id];
        continue;
      }
      const node = (nodes[id] ??= {});
      for (const [k, x] of Object.entries(v))
        if (x == null) Reflect.deleteProperty(node, k);
        else Reflect.set(node, k, x);
    }
    const entries = Object.entries(p.nodes ?? {});
    for (let i = 0; i < entries.length; i += 500) {
      const part = { nodes: Object.fromEntries(entries.slice(i, i + 500)) };
      if (map) map.save(part);
      else
        write(async () => {
          await api("PATCH", path + "/map/view", part);
        });
    }
    if (refresh) restart((x) => x + 1);
  }
  function save(p: MapViewPatch) {
    const nodes = view.current.nodes;
    if (p.resetPositions)
      p = {
        nodes: Object.fromEntries(
          Object.keys(nodes).map((id) => [
            id,
            {
              network: null,
              brain: null,
              galaxy: null,
              dna: null,
              x: null,
              y: null,
            },
          ]),
        ),
      };
    const before = {
      nodes: Object.fromEntries(
        Object.entries(p.nodes ?? {}).map(([id, v]) => [
          id,
          !v
            ? (nodes[id] ?? null)
            : Object.fromEntries(
                Object.keys(v).map((k) => [
                  k,
                  Reflect.get(nodes[id] ?? {}, k) ?? null,
                ]),
              ),
        ]),
      ),
    };
    record({ undo: () => patch(before), redo: () => patch(p) });
    patch(p, false);
  }
  const notes = book.notes,
    dto = useMemo(
      () => map?.dto ?? graph(project, notes),
      [map?.dto, notes, project],
    );
  function editor(id?: string) {
    const n = notes.find((x) => x.id === id);
    open(
      n
        ? {
            ...n,
            links: notes
              .filter((x) => n.links.includes(x.id) || x.links.includes(n.id))
              .map((x) => x.id),
          }
        : {
            id: "atlas:file/" + crypto.randomUUID(),
            title: "Без названия",
            text: "",
            links: [],
          },
    );
  }
  // Read a small revision marker before loading agent edits. Never replace an open draft.
  useEffect(() => {
    if (!account || edit || pending || error) return;
    let cancelled = false;
    async function check() {
      if (document.hidden) return;
      try {
        const r = await api<{ version: number }>("GET", path + "/book/version");
        if (cancelled || r.version <= version.current) return;
        const next = (await api<Data>("GET", path + "/book")).book;
        if (cancelled || next.version <= version.current) return;
        version.current = next.version;
        record({ undo: () => apply(book), redo: () => apply(next) });
        set(next);
      } catch {
        /* edits still require a matching version */
      }
    }
    const timer = setInterval(check, 8000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [edit, pending, error, book]);
  const scene = book.scenes[layer];
  const tools = (
    <>
      <div className="history glass">
        <button
          aria-label="Отменить"
          disabled={!past.length}
          onClick={() => step(true)}
        >
          <RiArrowGoBackLine size={19} />
        </button>
        <button
          aria-label="Повторить"
          disabled={!future.length}
          onClick={() => step(false)}
        >
          <RiArrowGoForwardLine size={19} />
        </button>
      </div>
      {!map && (
        <>
          <button
            className="add-note"
            aria-label="Добавить запись"
            onClick={() => editor()}
          >
            <RiAddLine size={29} />
          </button>
          {!notes.length && (
            <div className="empty-note">
              Нажми «+», чтобы написать первую заметку. Связать записи можно в
              редакторе.
            </div>
          )}
        </>
      )}
    </>
  );
  return (
    <>
      <Spatial
        {...map}
        dto={dto}
        view={view.current}
        save={save}
        header={
          map?.header ?? (
            <Link className="glass px-4 py-3 text-sm truncate" to={path}>
              ‹　{project.name}
            </Link>
          )
        }
        studio={{
          epoch,
          tools,
          record,
          editor: map ? undefined : editor,
          scene,
          save: (v: Scene) =>
            change({ ...book, scenes: { ...book.scenes, [layer]: v } }),
        }}
      />
      {edit && (
        <NoteEditor
          note={edit}
          notes={notes}
          close={() => open(undefined)}
          commit={(n) => {
            const other = notes.map((x) =>
              x.links.includes(edit.id)
                ? { ...x, links: x.links.filter((id) => id !== edit.id) }
                : x,
            );
            const next = n
              ? other.some((x) => x.id === n.id)
                ? other.map((x) => (x.id === n.id ? n : x))
                : [...other, n]
              : other.filter((x) => x.id !== edit.id);
            change({ ...book, notes: next });
          }}
        />
      )}
      {(error || pending > 0) && (
        <div
          role="status"
          className="absolute z-50 left-3 top-16 max-w-xs text-xs bg-white rounded-xl p-2"
        >
          {error || "Сохранение…"}
        </div>
      )}
    </>
  );
}
function NoteEditor({
  note,
  notes,
  commit,
  close,
}: {
  note: Note;
  notes: Note[];
  commit: (n?: Note) => void;
  close: () => void;
}) {
  const [draft, set] = useState(note),
    [links, show] = useState(false);
  const others = notes.filter((n) => n.id !== note.id);
  return (
    <div className="note-editor">
      <div className="flex items-center justify-between">
        <button
          aria-label="Закрыть без сохранения"
          className="glass size-11"
          onClick={close}
        >
          <RiCloseLine />
        </button>
        <span className="text-xs opacity-60">Личная запись</span>
        {notes.some((n) => n.id === note.id) ? (
          <button
            aria-label="Удалить запись"
            className="glass size-11"
            onClick={() => commit()}
          >
            <RiDeleteBinLine size={18} />
          </button>
        ) : (
          <span className="size-11" />
        )}
      </div>
      <input
        className="mt-5 text-3xl font-extrabold outline-none"
        aria-label="Заголовок"
        value={draft.title}
        maxLength={120}
        autoFocus
        onFocus={(e) => e.target.select()}
        onChange={(e) => set({ ...draft, title: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === "Enter")
            e.currentTarget.parentElement?.querySelector("textarea")?.focus();
        }}
      />
      <textarea
        placeholder="Начни писать…"
        className="flex-1 min-h-16 resize-none py-4 outline-none"
        value={draft.text}
        maxLength={60000}
        onChange={(e) => set({ ...draft, text: e.target.value })}
      />
      {links && (
        <section className="max-h-[30dvh] overflow-auto py-4">
          {!others.length && "Создай ещё одну запись, чтобы связать их."}
          {others.map((n) => (
            <label key={n.id} className="flex gap-3 py-2 break-all">
              <input
                type="checkbox"
                checked={draft.links.includes(n.id)}
                onChange={(e) =>
                  set({
                    ...draft,
                    links: e.target.checked
                      ? [...draft.links, n.id]
                      : draft.links.filter((i) => i !== n.id),
                  })
                }
              />
              {n.title}
            </label>
          ))}
        </section>
      )}
      <div className="flex justify-between">
        <button className="glass px-5 text-sm" onClick={() => show(!links)}>
          Связи · {draft.links.length}
        </button>
        <button
          className="bg-brand text-white rounded-full size-12 grid place-items-center"
          aria-label="Сохранить запись"
          onClick={() =>
            commit({ ...draft, title: draft.title.trim() || "Без названия" })
          }
        >
          <RiCheckLine size={28} />
        </button>
      </div>
    </div>
  );
}
