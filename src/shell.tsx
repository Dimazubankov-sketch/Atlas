import type { UserDto } from "@atlas/shared";
import {
  RiCloseLine,
  RiCodeSSlashLine,
  RiFolder3Line,
  RiHome5Line,
  RiLogoutBoxRLine,
  RiNodeTree,
  RiPulseLine,
  RiRobot2Line,
  RiSearchLine,
  RiSettings3Line,
  RiStackLine,
  RiTaskLine,
  RiUser3Line,
  type RemixiconComponentType,
} from "@remixicon/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { NavLink, Outlet, useLocation, useMatch, useNavigate } from "react-router-dom";
import { api, signedOut } from "./api";
import { Avatar, cx, Logo } from "./ui";

const NAV: { to: string; label: string; icon: RemixiconComponentType }[] = [
  { to: "/", label: "Главная", icon: RiHome5Line },
  { to: "/projects", label: "Проекты", icon: RiFolder3Line },
  { to: "/hub", label: "AtlasHub", icon: RiStackLine },
  { to: "/map", label: "Карта", icon: RiNodeTree },
  { to: "/code", label: "Код", icon: RiCodeSSlashLine },
  { to: "/agents", label: "Агенты", icon: RiRobot2Line },
  { to: "/tasks", label: "Задачи", icon: RiTaskLine },
  { to: "/profile", label: "Профиль", icon: RiUser3Line },
  { to: "/settings", label: "Настройки", icon: RiSettings3Line },
];

// Sections of the product that are not built yet. Shown as unavailable, never as working links.
const LATER: { label: string; icon: RemixiconComponentType; stage: number }[] = [
  { label: "Активность", icon: RiPulseLine, stage: 9 },
  { label: "Поиск", icon: RiSearchLine, stage: 11 },
];

/** The menu itself: the same on the desktop rail and in the phone drawer. */
function Navigation({ user, onNavigate }: { user: UserDto; onNavigate?: () => void; }) {
  return (
    <>
      {/* The sections scroll on their own when the screen is short; the account stays at the bottom. */}
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1">
      <nav aria-label="Основная навигация" className="space-y-1">
        {NAV.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            // A finger that swipes the menu shut over an item must not start dragging the link.
            draggable={false}
            end={to === "/"}
            onClick={onNavigate}
            className={({ isActive }) =>
              cx(
                "flex h-11 items-center gap-3 rounded-control px-3 text-[15px] font-semibold transition-colors md:h-10",
                isActive ? "bg-brand-tint/70 text-brand" : "text-ink hover:bg-brand-wash",
              )
            }
          >
            <Icon size={20} aria-hidden />
            {label}
          </NavLink>
        ))}
      </nav>
      <p className="mt-5 px-3 text-xs font-semibold uppercase tracking-wider text-faint">В разработке</p>
      <ul className="mt-1.5 space-y-0.5">
        {LATER.map(({ label, icon: Icon, stage }) => (
          <li key={label} aria-disabled className="flex h-9 items-center gap-3 rounded-control px-3 text-[15px] font-medium text-faint">
            <Icon size={20} aria-hidden />
            <span className="flex-1">{label}</span>
            <span className="rounded-full border border-line px-2 py-0.5 text-[11px] font-semibold">этап {stage}</span>
          </li>
        ))}
      </ul>
      </div>
      <div className="shrink-0 pt-4">
        <div className="flex items-center gap-3 rounded-card border border-line p-3">
          <Avatar name={user.displayName} size={36} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold">{user.displayName}</p>
            <p className="truncate text-xs text-muted">@{user.username}</p>
          </div>
        </div>
      </div>
    </>
  );
}

/** Two bars, as the round menu button of Vibex and VoidOps Mail. */
function MenuGlyph() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M4 8h16M4 16h11" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

const DRAWER_MAX = 300;

/**
 * Phones: the side menu slides in from the left over a dimmed page.
 * Closes on: a menu item, the close button, a tap on the dimmed page, Esc, a swipe to the left (it follows the
 * finger), and on any route change. Opening is the button only: a swipe from the left edge is Safari's "back".
 * Behaviour modelled on the VOIDEX drawer (Vibex, VoidOps Mail), written for Atlas without depending on it.
 */
function MobileDrawer({ open, onClose, children }: { open: boolean; onClose: () => void; children: React.ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const [dragX, setDragX] = useState<number | null>(null); // px the finger pulled the panel to the left
  const drag = useRef<{ id: number; x: number; y: number; t: number; on: boolean } | null>(null);
  const dragged = useRef(false); // a swipe just ended: the click it produces must not follow a link

  useEffect(() => {
    if (!open) return;
    closeBtn.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    // The page behind must not scroll under the finger (iOS Safari included).
    const html = document.documentElement;
    const before = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", key);
      html.style.overflow = before;
    };
  }, [open, onClose]);

  // Swipe left closes. Only clearly horizontal moves count: vertical ones scroll the menu.
  const down = (e: ReactPointerEvent) => {
    if (!open || e.button !== 0) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), on: false };
  };
  const move = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
        drag.current = null;
        return;
      }
      if (dx > -10) return;
      d.on = true;
    }
    setDragX(Math.min(0, dx));
  };
  const up = (e: ReactPointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.id !== e.pointerId || !d.on) return;
    const width = panel.current?.offsetWidth ?? DRAWER_MAX;
    const dx = Math.min(0, e.clientX - d.x);
    const speed = dx / Math.max(1, performance.now() - d.t);
    setDragX(null);
    dragged.current = true;
    window.setTimeout(() => (dragged.current = false), 300);
    if (-dx > width * 0.35 || speed < -0.5) onClose();
  };
  const cancel = () => {
    drag.current = null;
    setDragX(null);
  };

  const width = panel.current?.offsetWidth ?? DRAWER_MAX;
  const shown = open ? (dragX === null ? 1 : Math.max(0, 1 + dragX / width)) : 0;
  const dragging = dragX !== null;

  return (
    <div className="md:hidden" aria-hidden={!open}>
      <div
        className={cx("fixed inset-0 z-40 touch-none bg-ink/45", !dragging && "transition-opacity duration-300", !open && "pointer-events-none")}
        style={{ opacity: shown }}
        onClick={onClose}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        data-testid="drawer-backdrop"
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Меню"
        inert={!open}
        className={cx(
          "fixed inset-y-0 left-0 z-50 flex w-[min(300px,84vw)] flex-col rounded-r-[28px] bg-white px-4",
          "pb-[max(env(safe-area-inset-bottom),16px)] pl-[max(env(safe-area-inset-left),16px)] pt-[max(env(safe-area-inset-top),12px)]",
          "shadow-[8px_0_40px_rgb(28_21_48/0.18)]",
          !dragging && "transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]",
        )}
        style={{ transform: `translateX(${open ? (dragX ?? 0) : -105}${open ? "px" : "%"})`, touchAction: "pan-y" }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        onClickCapture={(e) => {
          if (!dragged.current) return;
          e.preventDefault();
          e.stopPropagation();
        }}
        data-testid="drawer"
      >
        <div className="flex h-14 shrink-0 items-center justify-between pl-1">
          <Logo size={30} wordmark />
          <button
            ref={closeBtn}
            type="button"
            onClick={onClose}
            aria-label="Закрыть меню"
            className="grid h-11 w-11 place-items-center rounded-full text-muted hover:bg-brand-wash hover:text-ink"
          >
            <RiCloseLine size={24} />
          </button>
        </div>
        <div className="mt-1 flex min-h-0 flex-1 flex-col">{children}</div>
      </div>
    </div>
  );
}

export function AppShell({ user }: { user: UserDto }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [menu, setMenu] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);
  // The map takes the whole area beside the menu (no page column, no page scroll): its canvas fills what is left.
  const mapA = useMatch("/projects/:id/map"), mapB = useMatch("/map-demo");
  const full = !!(mapA || mapB);
  // Any navigation (a link inside a page, back/forward) closes the menu.
  useEffect(() => setMenu(false), [location.pathname]);
  const close = () => {
    setMenu(false);
    menuBtn.current?.focus({ preventScroll: true });
  };

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[248px_1fr]">
      {/* Desktop: left navigation */}
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line bg-white p-4 md:flex">
        <div className="mb-6 px-2 py-1.5">
          <Logo wordmark />
        </div>
        <Navigation user={user} />
      </aside>

      <div className={cx("min-w-0", full && "flex h-dvh flex-col overflow-hidden")}>
        {/* Phone: top bar with the menu button on the left */}
        <header className="sticky top-0 z-30 shrink-0 border-b border-line bg-white/90 pt-[env(safe-area-inset-top)] backdrop-blur md:hidden">
          <div className="flex h-14 items-center gap-3 pl-[max(env(safe-area-inset-left),16px)] pr-[max(env(safe-area-inset-right),16px)]">
            <button
              ref={menuBtn}
              type="button"
              onClick={() => setMenu(true)}
              aria-label="Открыть меню"
              aria-expanded={menu}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white text-ink shadow-[0_0_0_1px_rgb(28_21_48/0.06),0_2px_10px_rgb(117_36_245/0.14)] hover:bg-brand-wash"
              data-testid="menu-button"
            >
              <MenuGlyph />
            </button>
            <Logo size={38} wordmark />
          </div>
        </header>
        {full ? (
          <main className="relative min-h-0 flex-1 overflow-y-auto" data-testid="map-main">
            <Outlet />
          </main>
        ) : (
          <main className="mx-auto w-full max-w-[920px] px-4 pb-[max(env(safe-area-inset-bottom),40px)] pt-6 md:px-8 md:pb-12 md:pt-10">
            <Outlet />
          </main>
        )}
      </div>

      <MobileDrawer open={menu} onClose={close}>
        <Navigation user={user} onNavigate={() => setMenu(false)} />
      </MobileDrawer>
    </div>
  );
}
