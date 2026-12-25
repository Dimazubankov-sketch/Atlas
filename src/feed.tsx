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
}: {
  user: UserDto;
  saved?: boolean;
}) {
  const { handle } = useParams();
  const feed = useQuery<
    {
      following: boolean;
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
    handle ? p.author === handle : mode !== "Подписки" || p.following,
  );
  const [search, setSearch] = useState("");
  const key = "atlas.saved." + user.id;
  const [marks, setMarks] = useState<string[]>(() =>
    JSON.parse(localStorage.getItem(key) || "[]"),
  );
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () =>
      api<{ projects: ProjectDto[] }>("GET", "/projects").then(
        (r) => r.projects,
      ),
  });
  const q = search.trim().toLowerCase().replace(/^@/, "");
  const rows = [
    ...posts.map((p) => ({
      ...p,
      tag: "Atlas",
      url:
        p.author === user.username && account
          ? "/projects/" + p.id
          : "/author/" + p.author,
    })),
    ...(account || handle || mode === "Подписки" ? [] : projects.data || [])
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
  const items = rows.filter(
    (p) =>
      (!saved || marks.includes(p.id)) &&
      [p.author + "/" + p.title, p.about, p.tag]
        .join(" ")
        .toLowerCase()
        .includes(q),
  );
  return (
    <section>
      {handle && (
        <div className="mb-5">
          <h1 className="text-2xl font-bold">
            {posts[0]?.name} @{handle}
          </h1>
          <p>{posts[0]?.bio}</p>
          {account && handle !== user.username && posts.length > 0 && (
            <button
              className="text-brand font-bold"
              onClick={async () => {
                await cloud("/follow", {
                  handle,
                  active: !posts[0]?.following,
                });
                feed.refetch();
              }}
            >
              {posts[0]?.following ? "Отписаться" : "Подписаться"}
            </button>
          )}
          <p className="mt-3 text-muted">
            {posts.length} проектов · {posts.reduce((n, p) => n + p.count, 0)}{" "}
            реакций
          </p>
        </div>
      )}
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
        <Link
          to="/projects/new"
          className="flex items-center justify-center text-white bg-brand hover:bg-brand-strong px-5 rounded-2xl gap-2 h-12 font-bold text-sm max-sm:w-full"
        >
          <RiAddLine size={20} />
          Создать репозиторий
        </Link>
      </div>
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
          const active = marks.includes(p.id);
          const external = p.url.startsWith("https:");
          const info = (
            <>
              <div className="flex gap-3 items-center">
                <span className="size-11 rounded-2xl grid place-items-center bg-brand-wash text-brand font-extrabold text-xl">
                  {p.title.slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <h2 className="font-extrabold text-lg truncate">{p.title}</h2>
                  <p className="text-muted text-xs truncate">@{p.author}</p>
                </div>
              </div>
              <p className="mt-4 text-sm leading-6 line-clamp-3">{p.about}</p>
            </>
          );
          return (
            <article
              key={p.id}
              className="relative flex flex-col border border-line p-5 rounded-card hover:border-brand-soft transition bg-white shadow-card"
            >
              <div className="pr-9 flex-1">
                {external ? (
                  <a href={p.url} target="_blank" rel="noreferrer">
                    {info}
                  </a>
                ) : (
                  <Link to={p.url}>{info}</Link>
                )}
              </div>
              <button
                aria-label="В избранное"
                aria-pressed={active}
                className="absolute top-4 right-3 p-2 text-brand"
                onClick={() => {
                  const next = active
                    ? marks.filter((id) => id !== p.id)
                    : [...marks, p.id];
                  localStorage.setItem(key, JSON.stringify(next));
                  setMarks(next);
                }}
              >
                {active ? (
                  <RiBookmarkFill size={20} />
                ) : (
                  <RiBookmarkLine size={20} />
                )}
              </button>
              <footer className="mt-5 flex flex-wrap items-center gap-2 text-xs font-semibold text-muted">
                <RiGitRepositoryLine size={16} />
                {p.tag}
                {post && (
                  <>
                    <button
                      type="button"
                      className={post.active ? "text-brand" : "text-muted"}
                      aria-label="Реакция"
                      aria-pressed={post.active}
                      onClick={async () => {
                        if (!account) {
                          location.hash = "/access";
                          return;
                        }
                        await cloud("/like", {
                          id: p.id,
                          active: !post.active,
                        });
                        feed.refetch();
                      }}
                    >
                      {post.active ? "♥" : "♡"} {post.count}
                    </button>
                    {post.live && (
                      <a
                        href={"/published/" + post.id + "/"}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Сайт ↗
                      </a>
                    )}
                    {post.ready && (
                      <button
                        onClick={() =>
                          download("/public-zip?id=" + p.id, p.title + ".zip")
                        }
                      >
                        ZIP ↓
                      </button>
                    )}
                    <Link className="text-brand" to={"/author/" + p.author}>
                      Автор
                    </Link>
                  </>
                )}
                {external ? (
                  <a
                    className="ml-auto flex items-center gap-1"
                    href={p.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    GitHub
                    <RiArrowRightUpLine size={16} />
                  </a>
                ) : (
                  <Link className="ml-auto text-brand" to={p.url}>
                    {p.url.startsWith("/author") ? "Профиль →" : "Открыть →"}
                  </Link>
                )}
              </footer>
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
