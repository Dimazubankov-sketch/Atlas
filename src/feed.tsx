import { Author } from "./author";
import { RiStarLine, RiStarFill } from "@remixicon/react";
import { useQueryClient } from "@tanstack/react-query";
import { download } from "./history";
import type { UserDto, ProjectDto } from "@atlas/shared";
import { useQuery } from "@tanstack/react-query";
import {
  RiSearchLine,
  RiAddLine,
  RiBookmarkLine,
  RiBookmarkFill,
  RiArrowRightUpLine,
  RiGitRepositoryLine,
} from "@remixicon/react";
import { useState } from "react";
import { account, cloud } from "./cloud";
import { Link, useParams } from "react-router-dom";
import { api } from "./api";
const featured = [
  [
    "Dimazubankov-sketch",
    "Match",
    "Социальная сеть с чатами, историями и профилями.",
    "TypeScript",
  ],
  [
    "vitejs",
    "vite",
    "Инструменты для запуска и сборки веб-приложений.",
    "TypeScript",
  ],
  ["Dimazubankov-sketch", "VoidOps", "Почта для экосистемы Voidex.", "Web"],
  [
    "facebook",
    "react",
    "Библиотека для создания пользовательских интерфейсов.",
    "JavaScript",
  ],
  ["ollama", "ollama", "Запуск языковых моделей на своём компьютере.", "Go"],
  [
    "tailwindlabs",
    "tailwindcss",
    "Утилиты для оформления сайтов и приложений.",
    "CSS",
  ],
] as const;
export function Feed({
  user,
  saved = false,
  own = false,
}: {
  user: UserDto;
  saved?: boolean;
  own?: boolean;
}) {
  const params = useParams();
  const handle = own ? user.username : params.handle;
  const qc = useQueryClient();
  const [editing, edit] = useState(""),
    [message, say] = useState("");
  const [pending, setPending] = useState(false);
  const [notes, saveNotes] = useState<Record<string, string>>(() =>
    JSON.parse(localStorage.getItem("notes." + user.id) || "{}"),
  );
  const feed = useQuery<
    {
      avatar?: string;
      following: boolean;
      note?: string;
      cc0?: boolean;
      ready: boolean;
      live: boolean;
      id: string;
      title: string;
      author: string;
      about: string;
      active: boolean;
      count: number;
      name: string;
      bio: string;
    }[]
  >({
    queryKey: ["feed"],
    queryFn: () => cloud("/feed"),
    enabled: !!import.meta.env.VITE_LOCAL && !import.meta.env.DEV,
    staleTime: 0,
  });
  const [mode, choose] = useState("Рекомендации");
  const posts = (feed.data || []).filter((p) =>
    handle
      ? (!own || !!account) && p.author === handle
      : mode !== "Подписки" || p.following,
  );
  const [search, setSearch] = useState("");
  const key = "atlas.saved." + user.id;
  const [marks, setMarks] = useState<string[]>(() =>
    JSON.parse(localStorage.getItem(key) || "[]"),
  );
  const starKey = "atlas.stars." + user.id;
  const [stars, setStars] = useState<string[]>(() =>
    JSON.parse(localStorage.getItem(starKey) || "[]"),
  );
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () =>
      api<{ projects: ProjectDto[] }>("GET", "/projects").then(
        (r) => r.projects,
      ),
  });
  const q = handle ? "" : search.trim().toLowerCase().replace(/^@/, "");
  const rows = [
    ...posts.map((p) => ({
      ...p,
      tag: "Atlas",
      url:
        p.author === user.username && account
          ? "/projects/" + p.id
          : "/public/" + p.id,
    })),
    ...(account || (handle && !own) || mode === "Подписки"
      ? []
      : projects.data || []
    )
      .filter((p) => p.visibility === "public")
      .map((p) => ({
        id: p.id,
        author: p.source?.fullName.split("/")[0] || user.username,
        title: p.name,
        about: p.description,
        tag: "Atlas",
        url: "/projects/" + p.id + (p.source ? "/map" : ""),
      })),
    ...(handle ||
    mode !== "Рекомендации" ||
    document.documentElement.dataset.focus === "true"
      ? []
      : featured
    ).map(([author, title, about, tag]) => ({
      id: author + "/" + title,
      author,
      title,
      about,
      tag,
      url: "https://github.com/" + author + "/" + title,
    })),
  ];
  async function note(
    id: string,
    text: string,
    save: boolean,
    remote: boolean,
  ) {
    setPending(true);
    say("");
    try {
      if (remote && account) {
        await cloud("/note", { id, text, saved: save });
        await feed.refetch();
      }
      const next = save
        ? [...new Set([...marks, id])]
        : marks.filter((x) => x !== id);
      localStorage.setItem(key, JSON.stringify(next));
      setMarks(next);
      if (!remote || !account) {
        const copy = { ...notes };
        if (save) copy[id] = text;
        else delete copy[id];
        localStorage.setItem("notes." + user.id, JSON.stringify(copy));
        saveNotes(copy);
      }
      edit("");
    } catch {
      say("Не удалось сохранить заметку");
    } finally {
      setPending(false);
    }
  }
  const items = rows.filter(
    (p) =>
      (!saved ||
        (account && posts.some((x) => x.id === p.id)
          ? posts.some((x) => x.id === p.id && x.note !== undefined)
          : marks.includes(p.id))) &&
      [p.author + "/" + p.title, "name" in p ? p.name : "", p.about, p.tag]
        .join(" ")
        .toLowerCase()
        .includes(q),
  );
  return (
    <section>
      {handle && (
        <Author handle={handle} user={user} localCount={rows.length} />
      )}
      {message && (
        <button onClick={() => say("")} role="status" className="text-danger">
          {message}
        </button>
      )}
      {!handle && (
        <div className="flex flex-wrap gap-3 mb-8">
          <label className="flex items-center flex-1 gap-3 min-w-48 h-12 bg-[#f6f5f9] px-4 rounded-2xl focus-within:ring-2 ring-brand-soft">
            <RiSearchLine size={21} className="text-muted" />
            <input
              type="search"
              placeholder="Автор или репозиторий"
              className="outline-none! w-full min-w-0"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <Link className="glass h-12 px-4 font-bold text-sm max-sm:w-full whitespace-nowrap" to="/notebook/new">＋ Пустая карта</Link>
          <Link
            to="/projects/new"
            className="flex items-center justify-center text-white bg-brand hover:bg-brand-strong px-5 rounded-2xl gap-2 h-12 font-bold text-sm max-sm:w-full"
          >
            <RiAddLine size={20} />
            Создать репозиторий
          </Link>
        </div>
      )}
      {!handle && !saved && (
        <div className="flex gap-4 text-sm font-bold mb-5 overflow-x-auto">
          {["Рекомендации", "Подписки", "Новые"].map((m) => (
            <button
              key={m}
              onClick={() => choose(m)}
              className={
                mode === m
                  ? "text-brand border-b-2 border-brand pb-2"
                  : "text-muted pb-2"
              }
            >
              {m}
            </button>
          ))}
        </div>
      )}
      <h1 className="font-extrabold text-2xl mb-5">
        {saved ? "Избранное" : q ? "Результаты поиска" : "Открытые проекты"}
      </h1>
      <div className="grid lg:grid-cols-2 gap-4">
        {items.map((p) => {
          const post = posts.find((r) => r.id === p.id);
          const memo = post?.note ?? notes[p.id] ?? "";
          const active =
            post && account ? post.note !== undefined : marks.includes(p.id);
          const external = p.url.startsWith("https:");
          const localAuthor = !post && !external && p.author === user.username;
          const profile = post
            ? "#/author/" + encodeURIComponent(p.author)
            : localAuthor
              ? "#/profile"
              : "https://github.com/" + encodeURIComponent(p.author);
          const star = post ? post.active : stars.includes(p.id);
          return (
            <article
              key={p.id}
              className="relative flex flex-col min-w-0 border border-line rounded-card p-5 shadow-card"
            >
              <div className="flex items-center gap-3">
                <a
                  className="shrink-0 size-11 rounded-full overflow-hidden grid place-items-center bg-brand-wash text-brand font-extrabold text-xl"
                  href={profile}
                  aria-label={"Профиль @" + p.author}
                >
                  {post?.avatar ? (
                    <img
                      className="size-full object-cover"
                      alt=""
                      src={post.avatar}
                    />
                  ) : (
                    (post?.name || p.author).slice(0, 1).toUpperCase()
                  )}
                </a>
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg font-extrabold truncate">
                    {external ? (
                      <a target="_blank" rel="noreferrer" href={p.url}>
                        {p.title}
                      </a>
                    ) : (
                      <Link to={p.url}>{p.title}</Link>
                    )}
                  </h2>
                  {post ? (
                    <Link
                      className="text-brand text-sm truncate block"
                      to={"/author/" + p.author}
                    >
                      @{p.author}
                    </Link>
                  ) : (
                    <a
                      href={profile}
                      className="text-sm text-muted truncate block"
                    >
                      @{p.author}
                    </a>
                  )}
                </div>
                <button
                  className="glass size-10 shrink-0"
                  aria-label={
                    active ? "Убрать из избранного" : "Сохранить на потом"
                  }
                  disabled={pending}
                  aria-pressed={active}
                  onClick={() => {
                    if (active && memo) {
                      edit(p.id);
                      return;
                    }
                    note(p.id, "", !active, !!post);
                  }}
                >
                  {active ? (
                    <RiBookmarkFill size={19} className="text-brand" />
                  ) : (
                    <RiBookmarkLine size={19} />
                  )}
                </button>
              </div>
              <p className="mt-4 mb-auto text-sm break-words line-clamp-3 leading-6">
                {p.about}
              </p>
              {post&&<Link className="text-brand text-sm mt-3" to={"/public/"+p.id}>Проект и материалы →</Link>}
              {memo && editing !== p.id && (
                <button
                  className="text-left mt-3 break-words rounded-xl bg-brand-wash p-3 text-sm"
                  onClick={() => edit(p.id)}
                >
                  {memo}
                </button>
              )}
              {editing === p.id && (
                <form
                  className="grid mt-3 gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    note(
                      p.id,
                      String(new FormData(e.currentTarget).get("memo")).trim(),
                      true,
                      !!post,
                    );
                  }}
                >
                  <textarea
                    autoFocus
                    className="rounded-xl border border-line p-3 text-sm"
                    placeholder="Личная заметка"
                    name="memo"
                    defaultValue={memo}
                    maxLength={500}
                  />
                  <div className="flex flex-wrap gap-3 text-sm font-semibold">
                    <button disabled={pending} className="text-brand">
                      Сохранить
                    </button>
                    <button type="button" onClick={() => edit("")}>
                      Отмена
                    </button>
                    {active && (
                      <button
                        className="text-danger"
                        type="button"
                        disabled={pending}
                        onClick={() => note(p.id, "", false, !!post)}
                      >
                        Убрать из избранного
                      </button>
                    )}
                  </div>
                </form>
              )}
              <footer className="flex items-center mt-5 flex-wrap gap-2 text-sm">
                {!post && <span className="text-muted text-xs">{p.tag}</span>}
                <button
                  className="glass star-btn gap-1 h-10 px-3"
                  disabled={pending}
                  aria-label={star ? "Убрать звезду" : "Поставить звезду"}
                  aria-pressed={star}
                  title={post ? "Звезда проекта" : "Звезда на этом устройстве"}
                  onClick={async () => {
                    if (!post) {
                      const next = star
                        ? stars.filter((x) => x !== p.id)
                        : [...stars, p.id];
                      localStorage.setItem(starKey, JSON.stringify(next));
                      setStars(next);
                      return;
                    }
                    if (!account) {
                      location.hash = "/access";
                      return;
                    }
                    setPending(true);
                    await qc.cancelQueries({ queryKey: ["feed"] });
                    const previous = feed.data;
                    qc.setQueryData(
                      ["feed"],
                      previous?.map((x) =>
                        x.id === p.id
                          ? {
                              ...x,
                              active: !star,
                              count: x.count + (star ? -1 : 1),
                            }
                          : x,
                      ),
                    );
                    try {
                      qc.setQueryData(
                        ["feed"],
                        await cloud("/like", { id: p.id, active: !star }),
                      );
                      qc.invalidateQueries({ queryKey: ["author", p.author] });
                    } catch {
                      qc.setQueryData(["feed"], previous);
                      say("Не удалось изменить звезду");
                    } finally {
                      setPending(false);
                    }
                  }}
                >
                  {star ? (
                    <RiStarFill color="#ffbf39" size={20} />
                  ) : (
                    <RiStarLine size={20} />
                  )}
                  {post?.count ?? (star ? 1 : 0)}
                </button>
                {active && editing !== p.id && !memo && (
                  <button
                    className="text-xs text-brand"
                    onClick={() => edit(p.id)}
                  >
                    Заметка
                  </button>
                )}
                {post?.live && (
                  <a
                    target="_blank"
                    rel="noreferrer"
                    href={"/published/" + p.id + "/"}
                  >
                    Сайт ↗
                  </a>
                )}
                {post?.ready &&
                  post.cc0 &&
                  account &&
                  post.author !== user.username && (
                    <button
                      className="glass h-10 px-3"
                      disabled={pending}
                      onClick={async () => {
                        setPending(true);
                        try {
                          const fork = await cloud("/fork", { id: p.id });
                          await qc.invalidateQueries({
                            queryKey: ["projects"],
                          });
                          location.hash = "/projects/" + fork.id + "/map";
                        } catch {
                          say("Не удалось скопировать проект");
                        } finally {
                          setPending(false);
                        }
                      }}
                    >
                      Создать приватную копию
                    </button>
                  )}
                {post?.ready ? (
                  <button
                    className="glass h-10 px-3 ml-auto"
                    onClick={() =>
                      download(
                        "/public-zip?id=" + p.id,
                        p.title + ".zip",
                      ).catch(() => say("Загрузка недоступна"))
                    }
                  >
                    Скачать ZIP
                  </button>
                ) : external ? (
                  <a
                    target="_blank"
                    rel="noreferrer"
                    className="ml-auto text-brand"
                    href={p.url}
                  >
                    GitHub ↗
                  </a>
                ) : !handle || !post ? (
                  <Link className="ml-auto text-brand" to={p.url}>
                    Открыть →
                  </Link>
                ) : (
                  <small className="ml-auto text-muted">Нет коммитов</small>
                )}
              </footer>
              {post?.ready && (
                <small className="mt-3 text-muted">
                  {post.cc0
                    ? "Материалы автора · CC0 1.0"
                    : "Условия использования уточни у автора"}
                </small>
              )}
            </article>
          );
        })}
      </div>
      {!items.length && (
        <p className="text-muted">
          {q
            ? "Совпадений нет. Попробуй другое имя."
            : saved
              ? "Нажми на закладку рядом с названием проекта."
              : mode === "Подписки"
                ? "Подпишись на автора в его профиле."
                : "Пока нет открытых проектов."}
        </p>
      )}
    </section>
  );
}
