import { account } from "./cloud";
import type { UserDto } from "@atlas/shared";
import {
  RiFolder3Line,
  RiHome5Line,
  RiMenu2Line,
  RiSettings3Line,
  RiUser3Line,
  RiBookmarkLine,
  RiRobot2Line,
  RiTaskLine,
  RiPaletteLine,
} from "@remixicon/react";
import { useEffect, useState, useRef } from "react";
import { NavLink, Outlet, useLocation, useMatch, Link } from "react-router-dom";
import { useMotionValue } from "motion/react";
import { PushDrawer } from "./push-drawer";
import { useEdgeSwipe } from "./edge-swipe";
import { Logo, Avatar } from "./ui";
const links = [
  ["/profile", "Моя страница", RiUser3Line],
  ["/", "Главная", RiHome5Line],
  ["/projects", "Мои проекты", RiFolder3Line],
  ["/saved", "Избранное", RiBookmarkLine],
  ["/tasks", "Задачи", RiTaskLine],
  ["/agents", "ИИ-агенты", RiRobot2Line],
  ["/mods", "Моды и оформление", RiPaletteLine],
  ["/settings", "Настройки", RiSettings3Line],
] as const;
export function AppShell({ user }: { user: UserDto }) {
  const root = useRef<HTMLDivElement>(null),
    progress = useMotionValue(0);
  const [open, setOpen] = useState(false);
  const loc = useLocation(),
    full = !!useMatch("/projects/:id/map") || loc.pathname.endsWith("/book") || loc.pathname === "/map-demo" || loc.pathname === "/showcase";
  const [mobile, setMobile] = useState(innerWidth < 768);
  useEffect(() => {
    const update = () => {
      setMobile(innerWidth < 768);
      setOpen(false);
    };
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  useEffect(() => {
    setOpen(false);
  }, [loc.pathname]);
  useEdgeSwipe(root, {
    enabled: mobile && (!full || open),
    open,
    setOpen,
    progress,
    width: 288,
  });
  const menu = (
    <nav className="flex h-full flex-col gap-1 overflow-y-auto p-3 pt-[max(20px,env(safe-area-inset-top))] pb-[max(20px,env(safe-area-inset-bottom))]">
      <Link to="/" className="mb-4 px-3" onClick={() => setOpen(false)}>
        <Logo size={32} wordmark />
      </Link>
      {links.map(([to, title, Icon]) => (
        <NavLink
          key={to}
          end={to === "/settings"}
          to={to}
          onClick={() => setOpen(false)}
          className={({ isActive }) =>
            "flex gap-3 items-center shrink-0 h-12 px-3 rounded-2xl text-[15px] font-semibold " +
            (isActive ? "bg-brand-wash text-brand" : "hover:bg-brand-wash ") +
            (to === "/settings" ? " mt-auto" : "")
          }
        >
          <Icon size={21} />
          {title}
        </NavLink>
      ))}
      {import.meta.env.VITE_LOCAL && (
        <Link
          className="px-3 py-2 text-sm font-semibold text-brand"
          to="/access"
        >
          {account ? "Выйти · @" + user.username : "Войти или создать аккаунт"}
        </Link>
      )}
    </nav>
  );
  const screen = (
    <div inert={open} className="flex flex-col min-h-0 flex-1 min-w-0">
      {mobile && (
        <header className="flex items-center justify-between px-4 shrink-0 h-14">
          <button
            className="grid size-11 place-items-center"
            onClick={() => setOpen(true)}
            aria-label="Открыть меню"
          >
            <RiMenu2Line />
          </button>
          <Link to="/">
            <Logo size={26} wordmark />
          </Link>
          <Link to="/profile" aria-label="Моя страница">
            <Avatar name={user.displayName} size={34} />
          </Link>
        </header>
      )}
      <main
        key={loc.pathname}
        data-testid={full ? "map-main" : undefined}
        className={
          "relative min-h-0 flex-1 overflow-y-auto " +
          (full ? "" : "px-4 pt-4 pb-16 md:p-9")
        }
      >
        <div className={full ? "h-full" : "mx-auto max-w-[920px]"}>
          <Outlet />
        </div>
      </main>
    </div>
  );
  return (
    <div ref={root} className="flex h-dvh overflow-hidden">
      {mobile ? (
        <PushDrawer
          width={288}
          progress={progress}
          open={open}
          onClose={() => setOpen(false)}
          menu={menu}
        >
          {screen}
        </PushDrawer>
      ) : (
        <>
          <aside className="w-60 border-r border-line shrink-0">{menu}</aside>
          {screen}
        </>
      )}
    </div>
  );
}
