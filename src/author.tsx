import { RiShare2Line, RiStarFill, RiCameraLine } from "@remixicon/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { UserDto } from "@atlas/shared";
import { useState } from "react";
import { Link } from "react-router-dom";
import { account, cloud } from "./cloud";
import { Avatar } from "./ui";
export function Author({
  handle,
  user,
  localCount,
}: {
  handle: string;
  user: UserDto;
  localCount: number;
}) {
  const own = user.username === handle && !!account,
    guest =
      !account &&
      handle === user.username &&
      !location.hash.includes("author/");
  const client = useQueryClient(),
    [notice, msg] = useState(""),
    [busy, setBusy] = useState(false);
  const { data, error, refetch } = useQuery({
    queryKey: ["author", handle],
    enabled: !guest,
    queryFn: () => cloud("/author?handle=" + encodeURIComponent(handle)),
  });
  const a = guest
    ? {
        name: user.displayName,
        bio: user.bio,
        followers: 0,
        stars: 0,
        projects: localCount,
      }
    : data;
  if (!a)
    return (
      <p className="mb-5">{error ? "Автор недоступен" : "Загрузка профиля…"}</p>
    );
  async function action(fn: () => Promise<void>) {
    setBusy(true);
    msg("");
    try {
      await fn();
    } catch (e) {
      if ((e as Error).name !== "AbortError")
        msg("Не удалось завершить действие. Попробуй ещё раз.");
    } finally {
      setBusy(false);
    }
  }
  async function share() {
    const url =
      location.origin +
      location.pathname +
      "#/author/" +
      encodeURIComponent(handle);
    if (navigator.share)
      await navigator.share({ title: a.name + " · Atlas", url });
    else {
      await navigator.clipboard.writeText(url);
      msg("Ссылка скопирована");
    }
  }
  async function avatar(f: File) {
    const img = await createImageBitmap(f);
    const c = document.createElement("canvas");
    c.width = c.height = 200;
    const side = Math.min(img.width, img.height);
    c.getContext("2d")!.drawImage(
      img,
      (img.width - side) / 2,
      (img.height - side) / 2,
      side,
      side,
      0,
      0,
      200,
      200,
    );
    img.close();
    await cloud("/avatar", { value: c.toDataURL("image/jpeg", 0.83) });
    await refetch();
    client.invalidateQueries({queryKey:["feed"]});
  }
  return (
    <section className="author-card">
      {!guest && (
        <button
          aria-label="Поделиться профилем"
          className="glass absolute right-5 top-5 size-11"
          disabled={busy}
          onClick={() => action(share)}
        >
          <RiShare2Line size={21} />
        </button>
      )}
      <div className="relative w-fit">
        {a.avatar ? (
          <img
            className="size-20 rounded-full object-cover"
            src={a.avatar}
            alt=""
          />
        ) : (
          <Avatar size={80} name={a.name} />
        )}
        {own && (
          <label className="glass absolute -bottom-1 -right-1 size-8 cursor-pointer">
            <RiCameraLine size={17} />
            <input
              type="file"
              className="sr-only"
              accept="image/*"
              aria-label="Загрузить аватар"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) action(() => avatar(f));
              }}
            />
          </label>
        )}
      </div>
      <h1 className="mt-4 text-[27px] font-extrabold tracking-tight break-words">
        {a.name}
      </h1>
      <p className="text-muted break-all">@{handle}</p>
      {a.bio && (
        <p className="mt-2 text-sm whitespace-pre-line break-words">{a.bio}</p>
      )}
      <div className="my-6 grid grid-cols-3 text-center">
        {[
          [a.stars, "Звёзды"],
          [a.followers, "Подписчики"],
          [a.projects, "Проекты"],
        ].map(([n, k], i) => (
          <div key={k}>
            <strong className="flex gap-1.5 items-center justify-center text-xl">
              {i === 0 && <RiStarFill size={20} />}
              {n}
            </strong>
            <span className="text-xs text-muted">{k}</span>
          </div>
        ))}
      </div>
      {own || guest ? (
        <Link
          className="glass w-full h-12"
          to={guest ? "/access" : "/profile/edit"}
        >
          {guest ? "Войти или зарегистрироваться" : "Редактировать профиль"}
        </Link>
      ) : (
        <button
          className="glass w-full h-12"
          disabled={busy}
          onClick={() =>
            action(async () => {
              if (!account) {
                location.hash = "/access";
                return;
              }
              await cloud("/follow", { handle, active: !a.following });
              await refetch();
              client.invalidateQueries({ queryKey: ["feed"] });
            })
          }
        >
          {a.following ? "Отписаться" : "Подписаться"}
        </button>
      )}
      {notice && (
        <p role="status" className="mt-3 text-sm">
          {notice}
        </p>
      )}
    </section>
  );
}
