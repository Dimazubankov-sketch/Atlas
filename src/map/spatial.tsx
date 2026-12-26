import { changeTheme } from "../mods";
import { Animation, type Controls } from "./animation";
import { useState, useEffect, useMemo, useRef } from "react";
import {
  RiAddLine,
  RiSubtractLine,
  RiFocus3Line,
  RiPlayFill,
  RiPauseFill,
  RiSearchLine,
  RiEqualizerLine,
  RiCloseLine,
  RiSunLine,
  RiMoonLine,
  RiFullscreenLine,
  RiArrowRightLine,
} from "@remixicon/react";
import type { MapViewProps } from "./map-view";
import { buildModel, pathOf } from "./model";
import { initial, orbit, type Options } from "./orbit";
import { presets } from "./space-model";
import { KINDS } from "./style";
import { NodePanel } from "./map-panel";
import { MapEngine } from "./engine";
const key = "atlas.orbit.2";
function load(): Options {
  try {
    const legacy = JSON.parse(localStorage.getItem("atlas.orbit.1") || "{}");
    return {
      ...initial,
      ...legacy,
      preset: initial.preset,
      ...JSON.parse(localStorage.getItem(key) || "{}"),
      scheme: "system",
    };
  } catch {
    return initial;
  }
}
export function Spatial(props: MapViewProps & { studio?: Controls }) {
  const studio = props.studio;
  const play = useRef(true);
  const active = !!studio?.scene?.tracks.length;
  const [options, set] = useState(load);
  const [version, bump] = useState(0);
  const [panel, show] = useState(""),
    [query, search] = useState(""),
    [sel, select] = useState(-1),
    [clean, hide] = useState(false);
  const ref = useRef(options);
  ref.current = clean ? { ...options, labels: 0 } : options;
  function patch(p: Partial<Options>) {
    const next = { ...options, ...p };
    studio?.record({ undo: () => apply(options), redo: () => apply(next) });
    apply(next);
  }
  function apply(next: Options) {
    set(next);
    ref.current = next;
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {}
    world.current?.invalidate();
  }
  const m = useMemo(() => buildModel(props.dto), [props.dto]);
  const engine = useMemo(
    () => new MapEngine(m, props.view),
    [m, studio?.epoch],
  );
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase(),
      list: number[] = [];
    for (let i = 0; i < m.n && list.length < 35; i++)
      if (
        m.kind[i] !== "group" &&
        (!q ||
          m.label[i]!.toLowerCase().includes(q) ||
          pathOf(m, i).toLowerCase().includes(q))
      )
        list.push(i);
    return list;
  }, [m, query]);
  const field = useRef<HTMLCanvasElement>(null),
    main = useRef<HTMLCanvasElement>(null),
    world = useRef<ReturnType<typeof orbit> | null>(null);
  useEffect(() => world.current?.invalidate(), [clean]);
  const [systemDark, theme] = useState(
    document.documentElement.dataset.theme === "dark",
  );
  useEffect(() => {
    const obs = new MutationObserver(() =>
      theme(document.documentElement.dataset.theme === "dark"),
    );
    obs.observe(document.documentElement, { attributes: true });
    return () => obs.disconnect();
  }, []);
  useEffect(() => {
    const api = orbit(
      m,
      field.current!,
      main.current!,
      () => ref.current,
      engine,
      props.view,
      props.save,
      (i) => {
        select(i);
        show("");
      },
      studio?.scene,
      () => play.current,
    );
    world.current = api;
    const id = props.focusId;
    if (id && m.index.has(id)) api.focus(m.index.get(id)!);
    else if (!studio?.scene?.camera?.focus) select(-1);
    return () => {
      api.dispose();
      world.current = null;
    };
  }, [m, props.focusId, studio?.scene, studio?.epoch]);
  const dark =
    options.scheme === "system" ? systemDark : options.scheme === "dark";
  const mode = (i: number) => {
    show("");
    patch({ preset: i });
  };
  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (document.querySelector(".note-editor")) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape") {
        if (panel) show("");
        else if (clean) hide(false);
        else world.current?.focus(-1);
        return;
      }
      if ((e.target as HTMLElement).closest("input,textarea,button,a,select"))
        return;
      switch (e.key) {
        case " ":
          mode((options.preset + 1) % presets.length);
          break;
        case "ArrowRight":
          world.current?.rotate(0.13, 0);
          break;
        case "ArrowLeft":
          world.current?.rotate(-0.13, 0);
          break;
        case "ArrowUp":
          world.current?.rotate(0, -0.13);
          break;
        case "ArrowDown":
          world.current?.rotate(0, 0.13);
          break;
        case "+":
        case "=":
          world.current?.zoom(1.25);
          break;
        case "-":
          world.current?.zoom(0.8);
          break;
        case "0":
          world.current?.reset();
          break;
        case "/":
          show("search");
          break;
        case "h":
        case "р":
          hide(!clean);
          break;
        default:
          return;
      }
      e.preventDefault();
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });
  const spinning = active
    ? play.current
    : options.preset === 3
      ? options.twist
      : options.spin;
  const toggle = (s: string) => show(panel === s ? "" : s);
  const selected = sel >= 0 && sel < m.n;
  return (
    <section
      className={
        "space-map " +
        (options.flat2d || studio?.editor ? "grid-map " : "") +
        (dark ? "night" : "day")
      }
      data-testid="space-map"
      aria-label="Карта проекта"
    >
      <canvas ref={field} aria-hidden="true" />
      <canvas
        ref={main}
        tabIndex={0}
        aria-label={
          props.dto.project.name +
          " · " +
          presets[options.preset] +
          ". Стрелки вращают карту, пробел меняет форму, 0 возвращает исходный вид."
        }
        data-testid="orbit"
        onPointerDown={() => show("")}
      />
      <button
        aria-label={clean ? "Вернуть управление" : "Скрыть управление"}
        className={"glass clean-btn " + (clean ? "only" : "")}
        onClick={() => {
          hide(!clean);
          show("");
        }}
      >
        {clean ? <RiCloseLine /> : <RiFullscreenLine size={18} />}
      </button>
      {!clean && (
        <>
          {studio?.tools}
          <div className="space-head">{props.header}</div>
          <div className="space-tools">
            <button
              className="glass"
              aria-label="Поиск по карте"
              onClick={() => toggle("search")}
            >
              <RiSearchLine size={20} />
            </button>
            <button
              className="glass"
              aria-label={dark ? "Светлая карта" : "Тёмная карта"}
              onClick={() => changeTheme(dark ? "light" : "dark")}
            >
              {dark ? <RiSunLine size={20} /> : <RiMoonLine size={19} />}
            </button>
            <button
              className="glass"
              aria-label="Настройки карты"
              onClick={() => toggle("settings")}
            >
              <RiEqualizerLine size={20} />
            </button>
          </div>
          <div className="space-zoom glass">
            <button
              aria-label="Приблизить"
              onClick={() => world.current?.zoom(1.3)}
            >
              <RiAddLine size={20} />
            </button>
            <button
              aria-label="Отдалить"
              onClick={() => world.current?.zoom(0.77)}
            >
              <RiSubtractLine size={20} />
            </button>
            <button
              aria-label="Сбросить ракурс"
              onClick={() => world.current?.reset()}
            >
              <RiFocus3Line size={19} />
            </button>
          </div>
          <div className="space-dock">
            <div className="glass shapes">
              {presets.map((p, i) => (
                <button
                  key={p}
                  aria-pressed={options.preset === i}
                  onClick={() => mode(i)}
                >
                  {p}
                </button>
              ))}
            </div>
            <button
              className="glass spin"
              hidden={options.flat2d && !active && options.preset !== 3}
              aria-label={
                spinning ? "Пауза" : active ? "Воспроизвести" : "Автовращение"
              }
              onClick={() => {
                if (active) {
                  play.current = !play.current;
                  bump((x) => x + 1);
                  world.current?.invalidate();
                  return;
                }
                patch(
                  options.preset === 3
                    ? { twist: !options.twist }
                    : { spin: !options.spin },
                );
              }}
            >
              {spinning ? <RiPauseFill size={20} /> : <RiPlayFill size={20} />}
            </button>
          </div>
          <p className="space-count">
            Узлы · {props.dto.nodes.length}　Связи ·{" "}
            {props.dto.nodes.filter((t) => t[1] >= 0).length +
              m.links.filter((l) => !l.rollup).length}
          </p>
          {selected && !panel && (
            <div className="node-focus glass">
              <div className="flex-1 min-w-0">
                <span className="block text-xs opacity-70">
                  {studio?.editor ? "Запись" : KINDS[m.kind[sel]!].title}
                </span>
                <b className="block truncate">
                  {pathOf(m, sel) || m.label[sel]}
                </b>
              </div>
              <button
                onClick={() =>
                  studio?.editor ? studio.editor(m.id[sel]!) : show("node")
                }
                className="glass px-3 py-2 gap-1 text-xs"
              >
                {studio?.editor ? "Изменить" : "Подробнее"}{" "}
                <RiArrowRightLine size={15} />
              </button>
              <button
                aria-label="Снять выделение"
                onClick={() => world.current?.focus(-1)}
              >
                <RiCloseLine size={20} />
              </button>
            </div>
          )}
          {panel === "node" && selected && (
            <section
              className="space-sheet space-info"
              aria-label="Сведения об узле"
              role="dialog"
            >
              <NodePanel
                key={sel}
                engine={engine}
                dto={props.dto}
                node={sel}
                projectId={props.projectId}
                detail={props.detail}
                version={version}
                onClose={() => show("")}
                onGo={(i) => {
                  world.current?.focus(i);
                  show("node");
                }}
                onLook={(i, v) => {
                  if (v.color !== undefined)
                    engine.setNodeColor(i, v.color ?? undefined);
                  if (v.size !== undefined) engine.setNodeSize(i, v.size ?? 1);
                  if (v.label !== undefined)
                    engine.setNodeLabel(i, v.label ?? undefined);
                  props.save({ nodes: { [m.id[i]!]: v } });
                  bump((x) => x + 1);
                  world.current?.refresh();
                }}
                onResetNode={(i) => world.current?.restore(i)}
              />
            </section>
          )}
          {panel && panel !== "node" && (
            <section
              className="space-sheet"
              role="dialog"
              aria-label={
                panel === "settings" ? "Настройки карты" : "Найти узел"
              }
            >
              <div className="flex items-center justify-between gap-3 mb-3">
                <b>{panel === "settings" ? "Вид карты" : "Найти узел"}</b>
                <button
                  className="glass size-8"
                  aria-label="Закрыть"
                  onClick={() => show("")}
                >
                  <RiCloseLine size={18} />
                </button>
              </div>
              {panel === "settings" ? (
                <>
                  <div className="flex gap-2 mb-3">
                    {["2D", "3D"].map((s, i) => (
                      <button
                        className="glass px-5 py-2"
                        key={s}
                        aria-pressed={options.flat2d === (i === 0)}
                        onClick={() => patch({ flat2d: i === 0 })}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                  {studio && (
                    <Animation
                      studio={studio}
                      dto={props.dto}
                      selected={m.id[sel]}
                      capture={() => world.current?.capture()}
                      close={() => show("")}
                    />
                  )}
                  {(
                    [
                      [
                        "followers",
                        "Соседи при захвате · 0 только один",
                        0,
                        24,
                        1,
                      ],
                      ["glow", "Свечение", 0, 100, 1],
                      ["size", "Радиус узлов", 2, 8, 0.2],
                      ["lines", "Связи", 0, 100, 1],
                      ["dust", "Звёздная пыль", 0, 100, 1],
                      ["speed", "Скорость вращения", 1, 55, 1],
                    ] as const
                  ).map(([k, label, min, max, step]) => (
                    <label key={k} className="block mb-4 text-sm">
                      {label}
                      <output className="float-right tabular-nums">
                        {options[k]}
                      </output>
                      <input
                        className="w-full block mt-2"
                        type="range"
                        min={min}
                        max={max}
                        step={step}
                        value={options[k]}
                        onChange={(e) => patch({ [k]: Number(e.target.value) })}
                      />
                    </label>
                  ))}
                  <div className="text-sm">Подписи</div>
                  <div className="flex my-2 gap-2">
                    {["Скрыть", "Авто", "Больше"].map((p, i) => (
                      <button
                        key={p}
                        className="glass px-3 py-2 text-xs"
                        aria-pressed={options.labels === i}
                        onClick={() => patch({ labels: i })}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                  <p className="text-xs opacity-75 leading-5 my-4">
                    Коснись узла, чтобы вращать карту вокруг него. Зажми узел и
                    потяни для перемещения. Если связь слишком растянется, узел
                    отпружинит обратно. Два пальца или Shift сдвигают карту.
                  </p>
                  <button
                    className="glass py-2 w-full text-sm"
                    onClick={() => {
                      world.current?.restoreAll();
                      patch(initial);
                      world.current?.reset();
                    }}
                  >
                    Сбросить настройки
                  </button>
                </>
              ) : (
                <>
                  <input
                    autoFocus
                    className="w-full p-3 rounded-xl border border-current/20 mb-3"
                    type="search"
                    placeholder="Файл или модуль"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                  />
                  {matches.map((i) => (
                    <button
                      key={i}
                      className="block text-left truncate w-full text-sm p-2.5 rounded-xl hover:bg-violet-500/15"
                      onClick={() => world.current?.focus(i)}
                    >
                      {pathOf(m, i) || m.label[i]}
                    </button>
                  ))}
                  {!matches.length && <p>Ничего не найдено</p>}
                </>
              )}
            </section>
          )}
        </>
      )}
    </section>
  );
}
