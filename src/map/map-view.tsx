import type { MapColor, MapDto, MapSettings, MapViewDto, MapViewPatch } from "@atlas/shared";
import { RiAddLine, RiArrowRightSLine, RiCloseLine, RiFocus3Line, RiFullscreenLine, RiSearchLine, RiSettings3Line, RiSubtractLine } from "@remixicon/react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cx } from "../ui";
import { MapEngine } from "./engine";
import { MapSettingsPanel, NodeBall, NodePanel } from "./map-panel";
import { buildModel, pathOf } from "./model";
import { MapRenderer, type FrameStats } from "./renderer";
import { KINDS, LEVELS } from "./style";

const PANEL_W = 372;
const SAVE_MS = 500;
const CAMERA_MS = 1200;

/** What tests and measurements read from the map (attached to its container). */
export interface MapProbe {
  engine: MapEngine;
  frame: FrameStats & { ms: number; frames: number };
  /** Milliseconds it took to build the model and its layout. */
  built: number;
  /** Screen position and radius of a node, if it is alive. */
  at: (id: string) => { x: number; y: number; r: number } | null;
}

export interface MapViewProps {
  dto: MapDto;
  view: MapViewDto;
  /** Saves the person's view (debounced here; the model is never sent back). */
  save: (patch: MapViewPatch) => void;
  projectId?: string;
  /** Shown at the top left: where the person is (project name, a way back). */
  header?: ReactNode;
  /** A node to select and open once the map is up (a link from another layer or page). */
  focusId?: string | null;
  /** More about a node, below its facts in the panel (the architecture layer: relations and their evidence). */
  detail?: (nodeId: string, go: (nodeId: string) => void) => ReactNode;
}

/**
 * The interactive map: a canvas the engine draws on, the gestures that drive it, and the chrome around it
 * (search, zoom buttons, settings, the node panel: on the right on a wide window, a bottom sheet on a narrow one).
 */
export function MapView({ dto, view, save, projectId, header, focusId, detail }: MapViewProps) {
  // The two layers are different pictures: each keeps its own camera.
  const cameraKey = dto.layer === "architecture" ? "cameraArch" : "camera";
  const mapKey = `${dto.project.id}:${dto.layer ?? "files"}`;
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  // The engine lives as long as the model does. The view is read once: later saves must not rebuild the map.
  const firstView = useRef(view);
  const built = useMemo(() => {
    const t0 = performance.now();
    const model = buildModel(dto);
    const engine = new MapEngine(model, firstView.current);
    return { model, engine, ms: performance.now() - t0 };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dto]);
  const { model, engine } = built;
  // What «показать всё» shows. The architecture of a project with one repository is that repository's picture:
  // the project ball above it would take half the screen and say nothing.
  const home = useMemo(() => {
    if (dto.layer !== "architecture") return -1;
    const sources = model.kind.reduce<number[]>((a, k, i) => (k === "source" ? [...a, i] : a), []);
    return sources.length === 1 && model.childStart[sources[0]! + 1]! > model.childStart[sources[0]!]! ? sources[0]! : -1;
  }, [dto.layer, model]);
  const keptCamera = useRef<{ project: string; camera: { x: number; y: number; k: number } } | null>(null);
  const renderer = useMemo(() => new MapRenderer(engine), [engine]);

  const [selected, setSelected] = useState(-1);
  const [panel, setPanel] = useState(false);
  const [tall, setTall] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState(engine.settings);
  const [level, setLevel] = useState<0 | 1 | 2>(0);
  const [narrow, setNarrow] = useState(false);
  const [version, setVersion] = useState(0);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [grabbing, setGrabbing] = useState<"" | "grab" | "grabbing" | "pointer">("");

  // ── saving: changes pile up for a moment and go out together ──
  const pending = useRef<MapViewPatch>({});
  const saveTimer = useRef(0);
  const cameraTimer = useRef(0);
  const saveRef = useRef(save);
  saveRef.current = save;
  const flush = useCallback(() => {
    window.clearTimeout(saveTimer.current);
    const p = pending.current;
    pending.current = {};
    if (p.settings || p.nodes || p.resetPositions) saveRef.current(p);
  }, []);
  const queue = useCallback(
    (p: MapViewPatch) => {
      const cur = pending.current;
      // After «вернуть расположение» only positions set later may go with it.
      pending.current = { ...cur, ...p, settings: { ...cur.settings, ...p.settings }, nodes: { ...cur.nodes, ...p.nodes } };
      if (!Object.keys(pending.current.settings!).length) delete pending.current.settings;
      if (!Object.keys(pending.current.nodes!).length) delete pending.current.nodes;
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(flush, SAVE_MS);
    },
    [flush],
  );
  const cameraSoon = useCallback(() => {
    window.clearTimeout(cameraTimer.current);
    cameraTimer.current = window.setTimeout(() => queue({ settings: { [cameraKey]: engine.getCamera() } }), CAMERA_MS);
  }, [engine, queue]);
  useEffect(
    () => () => {
      window.clearTimeout(cameraTimer.current);
      flush();
    },
    [flush],
  );

  // ── the frame loop: runs only while there is something to show ──
  const raf = useRef(0);
  const wait = useRef(0);
  const probe = useRef<MapProbe["frame"]>({ nodes: 0, labels: 0, edges: 0, ms: 0, frames: 0 });
  const levelRef = useRef<0 | 1 | 2>(0);
  const kick = useCallback(() => {
    if (raf.current || wait.current || document.hidden) return;
    raf.current = requestAnimationFrame(function frame(now) {
      raf.current = 0;
      const cv = canvas.current;
      const ctx = cv?.getContext("2d");
      if (!cv || !ctx) return;
      const t0 = performance.now();
      const more = engine.tick(now / 1000);
      const dpr = Math.min(window.devicePixelRatio || 1, engine.settings.simplified ? 1.5 : 2);
      const stats = renderer.draw(ctx, dpr);
      probe.current = { ...stats, ms: performance.now() - t0, frames: probe.current.frames + 1 };
      const lv = engine.level();
      if (lv !== levelRef.current) setLevel((levelRef.current = lv));
      // A hidden tab draws nothing; it starts again when it is shown (visibilitychange).
      if (!more || document.hidden) return;
      // Only the idle drift: half the frame rate is enough, and on a phone it saves the battery.
      if (engine.drifting) {
        wait.current = window.setTimeout(() => {
          wait.current = 0;
          kick();
        }, engine.budget < 1000 ? 48 : 24);
      } else raf.current = requestAnimationFrame(frame);
    });
  }, [engine, renderer]);

  // ── size, device, motion preference ──
  useEffect(() => {
    const el = box.current!, cv = canvas.current!;
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const applyMotion = () => {
      engine.reducedMotion = motion.matches;
      setReduced(motion.matches);
      engine.wake();
      kick();
    };
    applyMotion();
    motion.addEventListener("change", applyMotion);
    let first = true;
    const size = () => {
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h) return;
      const isNarrow = w < 720;
      setNarrow(isNarrow);
      engine.budget = coarse || isNarrow ? 700 : 1400;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      engine.setViewport(w, h, { top: 56 });
      if (first) {
        first = false;
        const kept = keptCamera.current?.project === mapKey ? keptCamera.current.camera : firstView.current.settings[cameraKey];
        if (kept) engine.setCamera(kept);
        else engine.fit(false, home);
      }
      kick();
    };
    const ro = new ResizeObserver(size);
    ro.observe(el);
    size();
    const visible = () => {
      if (document.hidden) flush();
      else kick();
    };
    document.addEventListener("visibilitychange", visible);
    const p: MapProbe = {
      engine,
      built: built.ms,
      get frame() {
        return probe.current;
      },
      at: (id) => {
        const i = engine.model.index.get(id);
        return i === undefined || engine.on[i] !== 1 ? null : { x: engine.sx(engine.px[i]!), y: engine.sy(engine.py[i]!), r: engine.screenRadius(i) };
      },
    };
    (el as HTMLDivElement & { __atlasMap?: MapProbe }).__atlasMap = p;
    setSettings(engine.settings);
    setSelected(-1);
    setPanel(false);
    return () => {
      keptCamera.current = { project: mapKey, camera: engine.getCamera() };
      ro.disconnect();
      motion.removeEventListener("change", applyMotion);
      document.removeEventListener("visibilitychange", visible);
      cancelAnimationFrame(raf.current);
      window.clearTimeout(wait.current);
      raf.current = wait.current = 0;
    };
  }, [engine, built.ms, mapKey, cameraKey, kick, flush]);

  // ── the panel takes room: the free area of the map moves, the map calms down ──
  const sheetH = narrow && panel ? (tall ? 0.82 : 0.5) : 0;
  useEffect(() => {
    const h = box.current?.clientHeight ?? 0;
    engine.setInset({ right: !narrow && panel ? PANEL_W : 0, bottom: narrow ? (panel ? Math.round(h * sheetH) : selected >= 0 ? 76 : 0) : 0 });
    engine.calm = panel ? 1 : 0;
    kick();
  }, [engine, kick, narrow, panel, sheetH, selected]);

  const pick = useCallback(
    (i: number, open = false) => {
      engine.select(i);
      setSelected(i);
      if (i < 0) setPanel(false);
      else {
        engine.focus(i);
        if (open) setPanel(true);
        cameraSoon();
      }
      kick();
    },
    [engine, kick, cameraSoon],
  );

  // A link that names a node (from the other layer, from a page): select it and open its details, once.
  const focused = useRef<string | null>(null);
  useEffect(() => {
    if (!focusId || focused.current === `${mapKey}:${focusId}`) return;
    const i = model.index.get(focusId);
    if (i === undefined) return;
    // After the first layout pass, so the camera flies from where the map opened. Marked as done only when it
    // happened: a re-render in between starts the wait again instead of losing the request.
    const t = window.setTimeout(() => {
      focused.current = `${mapKey}:${focusId}`;
      pick(i, true);
    }, 60);
    return () => window.clearTimeout(t);
  }, [focusId, mapKey, model, pick]);

  // ── pointers: one finger or the mouse moves the map or a node; two fingers zoom and move ──
  useEffect(() => {
    const cv = canvas.current!;
    const pts = new Map<number, { x: number; y: number }>();
    let g: { id: number; node: number; x0: number; y0: number; x: number; y: number; moved: boolean; touch: boolean; vx: number; vy: number; t: number } | null = null;
    let pinch: { d: number; mx: number; my: number } | null = null;
    const pos = (ev: PointerEvent | WheelEvent) => {
      const r = cv.getBoundingClientRect();
      return { x: ev.clientX - r.left, y: ev.clientY - r.top };
    };
    const endDrag = () => {
      const saved = engine.dragEnd();
      if (saved) queue({ nodes: { [saved.id]: { x: saved.x, y: saved.y } } });
    };
    const down = (ev: PointerEvent) => {
      if (ev.pointerType === "mouse" && ev.button !== 0) return;
      const p = pos(ev);
      pts.set(ev.pointerId, p);
      try {
        cv.setPointerCapture(ev.pointerId);
      } catch {
        /* a synthetic pointer: nothing to capture */
      }
      engine.calm = 1;
      if (pts.size === 2) {
        // A second finger: whatever the first one was doing ends, the two zoom and move the map.
        if (g?.moved && g.node >= 0) endDrag();
        g = null;
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a!.x - b!.x, a!.y - b!.y) || 1, mx: (a!.x + b!.x) / 2, my: (a!.y + b!.y) / 2 };
      } else if (pts.size === 1) {
        const touch = ev.pointerType !== "mouse";
        g = { id: ev.pointerId, node: engine.hit(p.x, p.y, touch ? 10 : 3), x0: p.x, y0: p.y, x: p.x, y: p.y, moved: false, touch, vx: 0, vy: 0, t: performance.now() };
        setGrabbing(g.node >= 0 ? "grabbing" : "grab");
      }
      kick();
    };
    const move = (ev: PointerEvent) => {
      const p = pos(ev);
      if (!pts.has(ev.pointerId)) {
        // The mouse over the map: show what can be picked up.
        if (ev.pointerType === "mouse") {
          const h = engine.hit(p.x, p.y);
          if (h !== engine.hover) {
            engine.hover = h;
            engine.wake();
            setGrabbing(h >= 0 ? "pointer" : "");
            kick();
          }
        }
        return;
      }
      pts.set(ev.pointerId, p);
      if (pinch && pts.size >= 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a!.x - b!.x, a!.y - b!.y) || 1, mx = (a!.x + b!.x) / 2, my = (a!.y + b!.y) / 2;
        engine.pinch(mx, my, d / pinch.d, mx - pinch.mx, my - pinch.my);
        pinch = { d, mx, my };
      } else if (g && g.id === ev.pointerId) {
        if (!g.moved && Math.hypot(p.x - g.x0, p.y - g.y0) > (g.touch ? 8 : 4)) {
          g.moved = true;
          if (g.node >= 0) engine.dragStart(g.node, g.x0, g.y0);
        }
        if (g.moved) {
          if (g.node >= 0) engine.dragMove(p.x, p.y);
          else {
            const now = performance.now(), dt = Math.max(1, now - g.t) / 1000;
            g.vx = g.vx * 0.5 + ((p.x - g.x) / dt) * 0.5;
            g.vy = g.vy * 0.5 + ((p.y - g.y) / dt) * 0.5;
            g.t = now;
            engine.panBy(p.x - g.x, p.y - g.y);
          }
        }
        g.x = p.x;
        g.y = p.y;
      }
      kick();
    };
    const up = (ev: PointerEvent) => {
      if (!pts.delete(ev.pointerId)) return;
      if (pinch) {
        pinch = null;
        // One finger stays down: it goes on moving the map, never a node it happens to be over.
        const rest = [...pts.entries()][0];
        g = rest ? { id: rest[0], node: -1, x0: rest[1].x, y0: rest[1].y, x: rest[1].x, y: rest[1].y, moved: true, touch: true, vx: 0, vy: 0, t: performance.now() } : null;
        cameraSoon();
      } else if (g && g.id === ev.pointerId) {
        const cur = g;
        g = null;
        if (ev.type === "pointercancel") {
          if (cur.moved && cur.node >= 0) endDrag();
        } else if (!cur.moved) {
          // A click or a tap. On a node: select it; again on the selected one: its details. On the map: let go.
          if (cur.node >= 0) pick(cur.node, cur.node === engine.selected);
          else pick(-1);
        } else if (cur.node >= 0) endDrag();
        else {
          if (performance.now() - cur.t < 80) engine.throwCamera(cur.vx, cur.vy);
          cameraSoon();
        }
      }
      if (!pts.size) {
        engine.calm = panelRef.current ? 1 : 0;
        setGrabbing(engine.hover >= 0 ? "pointer" : "");
      }
      kick();
    };
    const wheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const p = pos(ev);
      const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1;
      // A trackpad pinch arrives as a wheel with ctrl: finer steps.
      engine.zoomAt(p.x, p.y, Math.exp(-ev.deltaY * unit * (ev.ctrlKey ? 0.01 : 0.0016)));
      cameraSoon();
      kick();
    };
    const leave = () => {
      if (engine.hover >= 0) {
        engine.hover = -1;
        engine.wake();
        kick();
      }
    };
    cv.addEventListener("pointerdown", down);
    cv.addEventListener("pointermove", move);
    cv.addEventListener("pointerup", up);
    cv.addEventListener("pointercancel", up);
    cv.addEventListener("pointerleave", leave);
    cv.addEventListener("wheel", wheel, { passive: false });
    return () => {
      cv.removeEventListener("pointerdown", down);
      cv.removeEventListener("pointermove", move);
      cv.removeEventListener("pointerup", up);
      cv.removeEventListener("pointercancel", up);
      cv.removeEventListener("pointerleave", leave);
      cv.removeEventListener("wheel", wheel);
    };
  }, [engine, kick, pick, queue, cameraSoon]);
  const panelRef = useRef(panel);
  panelRef.current = panel;

  const zoomBy = (f: number) => {
    engine.zoomAt(engine.viewX, engine.viewY, f);
    cameraSoon();
    kick();
  };
  const fit = () => {
    engine.fit(true, home);
    cameraSoon();
    kick();
  };
  const center = () => {
    engine.focus(0);
    cameraSoon();
    kick();
  };

  // Esc closes the innermost thing open, wherever the focus is (it may be nowhere after a panel changed its node).
  useEffect(() => {
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || ev.defaultPrevented) return;
      if (settingsOpen) setSettingsOpen(false);
      else if (panel) setPanel(false);
      else if (selected >= 0) pick(-1);
      else return;
      ev.preventDefault();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [settingsOpen, panel, selected, pick]);

  const onKey = (ev: React.KeyboardEvent) => {
    if ((ev.target as HTMLElement).closest("input, textarea, [role=dialog], [data-map-panel]")) return;
    const step = 80;
    if (ev.key === "+" || ev.key === "=") zoomBy(1.4);
    else if (ev.key === "-" || ev.key === "_") zoomBy(1 / 1.4);
    else if (ev.key === "0") fit();
    else if (ev.key === "ArrowLeft") engine.panBy(step, 0);
    else if (ev.key === "ArrowRight") engine.panBy(-step, 0);
    else if (ev.key === "ArrowUp") engine.panBy(0, step);
    else if (ev.key === "ArrowDown") engine.panBy(0, -step);
    else if (ev.key === "Enter" && selected >= 0) setPanel(true);
    else return;
    ev.preventDefault();
    cameraSoon();
    kick();
  };

  // ── changes of the look ──
  const look = (i: number, v: { color?: MapColor | null; size?: number | null; label?: boolean | null }) => {
    if (v.color !== undefined) engine.setNodeColor(i, v.color ?? undefined);
    if (v.size !== undefined) engine.setNodeSize(i, v.size ?? 1);
    if (v.label !== undefined) engine.setNodeLabel(i, v.label ?? undefined);
    queue({ nodes: { [model.id[i]!]: { ...pending.current.nodes?.[model.id[i]!], ...v } } });
    setVersion((n) => n + 1);
    kick();
  };
  const resetNode = (i: number) => {
    engine.resetNode(i);
    queue({ nodes: { [model.id[i]!]: { ...pending.current.nodes?.[model.id[i]!], x: null, y: null } } });
    kick();
  };
  const changeSettings = (s: MapSettings) => {
    engine.setSettings(s);
    setSettings(engine.settings);
    queue({ settings: s });
    kick();
  };
  const resetAll = () => {
    engine.resetPositions();
    // Positions waiting to be saved are dropped with the rest.
    const nodes = Object.fromEntries(Object.entries(pending.current.nodes ?? {}).map(([id, v]) => [id, v && { ...v, x: undefined, y: undefined }]));
    pending.current = { ...pending.current, nodes };
    queue({ resetPositions: true });
    engine.fit(true, home);
    kick();
  };

  // ── search: another way to reach a node (also the way for a keyboard and a screen reader) ──
  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    const out: number[] = [];
    for (let i = 0; i < model.n && out.length < 30; i++) if (model.kind[i] !== "group" && model.label[i]!.toLowerCase().includes(q)) out.push(i);
    return out;
  }, [model, query]);

  const sel = selected >= 0 && selected < model.n ? selected : -1;
  const round = "grid h-11 w-11 place-items-center text-ink hover:bg-brand-wash disabled:opacity-40";

  return (
    <div
      ref={box}
      tabIndex={0}
      onKeyDown={onKey}
      className="absolute inset-0 overflow-hidden bg-white outline-none [background-image:radial-gradient(1100px_circle_at_50%_38%,#F7F2FF_0%,#FFFFFF_62%)]"
      data-testid="map"
      data-level={level}
      data-narrow={narrow}
    >
      <canvas
        ref={canvas}
        role="img"
        aria-label={`Карта проекта «${dto.project.name}»: ${dto.nodes.length} узлов. Чтобы выбрать узел без мыши, воспользуйтесь поиском.`}
        className={cx("absolute inset-0 h-full w-full touch-none select-none", grabbing === "grabbing" ? "cursor-grabbing" : grabbing === "pointer" ? "cursor-pointer" : "cursor-grab")}
        data-testid="map-canvas"
      />
      <p className="sr-only" aria-live="polite">
        {sel >= 0 ? `Выбран узел: ${KINDS[model.kind[sel]!].title} ${model.label[sel]}` : ""}
      </p>

      {/* top: where we are, search, settings */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start gap-2 p-2.5 md:p-3">
        <div className="pointer-events-auto flex min-w-0 flex-1 items-center gap-2 md:flex-none">{header}</div>
        <div className="pointer-events-auto relative ml-auto flex items-center gap-2">
          <div className={cx("relative", searching ? "block" : "hidden md:block")}>
            <RiSearchLine size={17} className="pointer-events-none absolute left-3 top-[13px] text-faint" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onBlur={() => window.setTimeout(() => !query && setSearching(false), 150)}
              autoFocus={searching}
              placeholder="Найти узел"
              aria-label="Найти узел на карте"
              className="h-11 w-[min(250px,58vw)] rounded-full border border-line bg-white/95 pl-9 pr-3 text-sm shadow-card outline-none backdrop-blur focus:border-brand focus:ring-4 focus:ring-brand-tint/70"
              data-testid="map-search"
            />
            {query.trim().length >= 2 && (
              <ul className="absolute right-0 top-12 max-h-[min(50vh,360px)] w-[min(340px,86vw)] overflow-y-auto rounded-card border border-line bg-white p-1.5 shadow-[0_12px_40px_rgb(28_21_48/0.16)]" data-testid="map-search-results">
                {found.length === 0 && <li className="px-2.5 py-2 text-sm text-muted">Ничего не найдено.</li>}
                {found.map((i) => (
                  <li key={i}>
                    <button
                      type="button"
                      onClick={() => {
                        setQuery("");
                        setSearching(false);
                        pick(i);
                      }}
                      className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2 text-left hover:bg-brand-wash"
                    >
                      <NodeBall kind={model.kind[i]!} color={engine.color[i]} size={24} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{model.label[i]}</span>
                        <span className="block truncate text-xs text-muted">
                          {model.id[i]!.startsWith("atlas:arch/") ? [KINDS[model.kind[i]!].title, model.meta[i]?.path].filter(Boolean).join(" · ") : pathOf(model, i) || KINDS[model.kind[i]!].title}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {!searching && (
            <button type="button" onClick={() => setSearching(true)} aria-label="Найти узел" className={cx(round, "rounded-full border border-line bg-white/95 shadow-card md:hidden")} data-testid="map-search-open">
              <RiSearchLine size={19} />
            </button>
          )}
          <button type="button" onClick={() => setSettingsOpen((v) => !v)} aria-label="Настройки карты" aria-expanded={settingsOpen} className={cx(round, "rounded-full border border-line bg-white/95 shadow-card")} data-testid="map-settings-open">
            <RiSettings3Line size={19} />
          </button>
          {settingsOpen && (
            <div className="absolute right-0 top-12 z-20">
              <MapSettingsPanel value={settings} reduced={reduced} onChange={changeSettings} onReset={resetAll} onClose={() => setSettingsOpen(false)} />
            </div>
          )}
        </div>
      </div>

      {/* bottom left: the level of detail the camera is at */}
      <p
        className="pointer-events-none absolute left-3 rounded-full border border-line bg-white/90 px-3 py-1 text-xs font-semibold text-muted backdrop-blur transition-[bottom] duration-200"
        style={{ bottom: narrow ? (panel ? `calc(${sheetH * 100}% + 10px)` : sel >= 0 ? 86 : 12) : 12 }}
        data-testid="map-level"
      >
        {LEVELS[level]}
      </p>

      {/* zoom and camera */}
      <div
        className="absolute flex flex-col overflow-hidden rounded-2xl border border-line bg-white/95 shadow-card backdrop-blur transition-[right,bottom] duration-200"
        style={{ right: !narrow && panel ? PANEL_W + 12 : 12, bottom: narrow ? (panel ? `calc(${sheetH * 100}% + 10px)` : sel >= 0 ? 86 : 12) : 12 }}
        role="group"
        aria-label="Масштаб карты"
      >
        <button type="button" onClick={() => zoomBy(1.25)} aria-label="Приблизить" title="Приблизить" className={round} data-testid="map-zoom-in">
          <RiAddLine size={20} />
        </button>
        <button type="button" onClick={() => zoomBy(1 / 1.25)} aria-label="Отдалить" title="Отдалить" className={cx(round, "border-t border-line")} data-testid="map-zoom-out">
          <RiSubtractLine size={20} />
        </button>
        {sel>=0&&<button type="button" className={cx(round,"border-t border-line text-brand")} aria-label="Приблизить выбранный узел" title="Приблизить выбранный узел" onClick={()=>{engine.focus(sel);cameraSoon();kick()}}><RiFocus3Line size={18}/></button>}
        <button type="button" onClick={fit} aria-label="Показать всю карту" title="Показать всю карту" className={cx(round, "border-t border-line")} data-testid="map-fit">
          <RiFullscreenLine size={19} />
        </button>
        <button type="button" onClick={center} aria-label="К центру проекта" title="К центру проекта" className={cx(round, "border-t border-line")} data-testid="map-center">
          <RiFocus3Line size={19} />
        </button>
      </div>

      {/* a selected node: its name and the other way to its details (not only a second click) */}
      {sel >= 0 && !panel && (
        <div className="absolute inset-x-0 bottom-3 flex justify-center px-3" style={narrow ? { paddingRight: 68 } : undefined}>
          <div className="flex max-w-full items-center gap-2.5 rounded-full border border-line bg-white/95 py-1.5 pl-2 pr-1.5 shadow-[0_8px_28px_rgb(28_21_48/0.14)] backdrop-blur" data-testid="map-chip">
            <NodeBall kind={model.kind[sel]!} color={engine.color[sel]} size={34} />
            <span className="min-w-0">
              <span className="block max-w-[38vw] truncate text-sm font-bold md:max-w-[260px]">{model.label[sel]}</span>
              <span className="block text-xs text-muted">{KINDS[model.kind[sel]!].title}</span>
            </span>
            <button type="button" onClick={() => setPanel(true)} className="ml-1 inline-flex h-10 items-center gap-0.5 rounded-full bg-brand pl-4 pr-2.5 text-sm font-semibold text-white hover:bg-brand-strong" data-testid="map-details">
              Подробнее
              <RiArrowRightSLine size={18} aria-hidden />
            </button>
            <button type="button" onClick={() => pick(-1)} aria-label="Снять выделение" className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-brand-wash hover:text-ink">
              <RiCloseLine size={20} />
            </button>
          </div>
        </div>
      )}

      {/* details: on the right on a wide window, a bottom sheet on a narrow one (the map stays in view above it) */}
      {sel >= 0 && panel && (
        <aside
          data-map-panel
          aria-label="Сведения об узле"
          className={cx(
            "absolute z-10 bg-white",
            narrow ? "inset-x-0 bottom-0 rounded-t-[24px] shadow-[0_-10px_40px_rgb(28_21_48/0.16)] transition-[height] duration-200" : "inset-y-0 right-0 border-l border-line shadow-[-10px_0_40px_rgb(28_21_48/0.07)]",
          )}
          style={narrow ? { height: `${sheetH * 100}%` } : { width: PANEL_W }}
        >
          {narrow && (
            <button type="button" onClick={() => setTall((v) => !v)} aria-label={tall ? "Уменьшить панель" : "Увеличить панель"} className="flex h-6 w-full items-center justify-center" data-testid="map-sheet-handle">
              <span className="h-1.5 w-11 rounded-full bg-line" />
            </button>
          )}
          <div className={narrow ? "h-[calc(100%-24px)]" : "h-full"}>
            <NodePanel key={sel} engine={engine} dto={dto} node={sel} version={version} projectId={projectId} detail={detail} onClose={() => setPanel(false)} onGo={(i) => pick(i, true)} onLook={look} onResetNode={resetNode} />
          </div>
        </aside>
      )}
    </div>
  );
}
