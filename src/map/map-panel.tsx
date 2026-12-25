import { MAP_COLORS, MAP_NODE_SIZE, type MapColor, type MapDto, type MapNodeKind, type MapSettings } from "@atlas/shared";
import { RiArrowGoBackLine, RiCloseLine, RiCodeSSlashLine, RiExternalLinkLine, RiFocus3Line, RiNodeTree, RiTaskLine } from "@remixicon/react";
import { codeHref } from "../code/code-page";
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button, cx } from "../ui";
import type { MapEngine } from "./engine";
import { pathOf, realParent } from "./model";
import { COLOR_NAMES, EDGES, KINDS, PALETTE, STATES } from "./style";

/** The same ball as on the canvas, as an element (panel header, lists). */
export function NodeBall({ kind, color, size = 40 }: { kind: MapNodeKind; color?: MapColor; size?: number }) {
  const [light, base, deep] = PALETTE[color ?? KINDS[kind].color];
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center rounded-full"
      style={{ width: size, height: size, background: `radial-gradient(circle at 32% 28%, ${light}, ${base} 62%, ${deep})` }}
    >
      <svg width={size * 0.52} height={size * 0.52} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={size < 30 ? 2.4 : 2} strokeLinecap="round" strokeLinejoin="round">
        <path d={KINDS[kind].icon} />
      </svg>
    </span>
  );
}

const bytes = (n: number) => (n < 1024 ? `${n} Б` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} КБ` : `${(n / 1024 / 1024).toFixed(1)} МБ`);
const filesText = (n: number) => {
  const d = n % 10, h = n % 100;
  return `${n.toLocaleString("ru-RU")} ${d === 1 && h !== 11 ? "файл" : d >= 2 && d <= 4 && (h < 12 || h > 14) ? "файла" : "файлов"}`;
};
const SERVER = { vps: "VPS", cloud: "Облачный", dedicated: "Выделенный", physical: "Физический" } as const;

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3 py-1.5 text-sm">
      <dt className="w-[108px] shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 flex-1 break-words font-medium">{children}</dd>
    </div>
  );
}

export interface PanelProps {
  engine: MapEngine;
  dto: MapDto;
  node: number;
  /** Changes when the node's look changed, so the panel shows the new values. */
  version: number;
  /** A link into the project's own pages (absent on the demonstration page). */
  projectId?: string;
  /** More about the node, below its facts (the architecture layer). */
  detail?: (nodeId: string, go: (nodeId: string) => void) => ReactNode;
  onClose: () => void;
  onGo: (node: number) => void;
  onLook: (node: number, look: { color?: MapColor | null; size?: number | null; label?: boolean | null }) => void;
  onResetNode: (node: number) => void;
}

/** Details of one node: what it is, where it comes from, what it is related to, how it looks on this map. */
export function NodePanel({ engine, dto, node: i, projectId, detail, onClose, onGo, onLook, onResetNode }: PanelProps) {
  const m = engine.model;
  const kind = m.kind[i]!;
  const meta = m.meta[i];
  const style = KINDS[kind];
  const parent = realParent(m, i);
  const src = m.source[i]! >= 0 ? dto.sources.find((s) => s.node === m.id[m.source[i]!]) : undefined;
  const path = kind === "dir" || kind === "file" || kind === "submodule" ? pathOf(m, i) : "";
  // A part of the architecture (stage 4): it stands for a place in the repository and says how it is known.
  const arch = m.id[i]!.startsWith("atlas:arch/");
  const place = arch ? (meta?.path ?? "") : "";
  const placeIsFile = /\.[a-z0-9]{1,5}$/i.test(place);
  const state = meta?.state ? STATES[meta.state] : null;
  const children = useMemo(() => Array.from(m.childList.subarray(m.childStart[i]!, m.childStart[i + 1]!)), [m, i]);
  const linked = useMemo(() => m.links.filter((l) => l.a === i || l.b === i).map((l) => ({ other: l.a === i ? l.b : l.a, out: l.a === i, kind: l.kind })), [m, i]);
  const [all, setAll] = useState(false);
  const shown = all ? children : children.slice(0, 12);

  // Where «Открыть» leads: the existing ways of Atlas (the project's page; the file or folder on GitHub).
  const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");
  let open: { href: string; label: string; external: boolean } | null = null;
  if (kind === "project" && projectId) open = { href: `/projects/${projectId}`, label: "Открыть проект", external: false };
  else if(src&&!src.htmlUrl&&projectId)open={href:`/projects/${projectId}`,label:"Открыть проект",external:false};
  else if (src && kind === "source") open = { href: src.htmlUrl, label: "Открыть на GitHub", external: true };
  else if (src && place) open = { href: `${src.htmlUrl}/${placeIsFile ? "blob" : "tree"}/${encodeURIComponent(src.branch)}/${enc(place)}`, label: "Открыть на GitHub", external: true };
  else if (src && path) open = { href: `${src.htmlUrl}/${kind === "dir" ? "tree" : "blob"}/${encodeURIComponent(src.branch)}/${enc(path)}`, label: "Открыть на GitHub", external: true };

  const source =
    kind === "group"
      ? "Группа отображения Atlas: так карта показывает остаток большой папки. В репозитории такого объекта нет."
      : arch && src
        ? `Анализ кода Atlas · ${src.fullName}${src.commit ? ` · ${src.commit.slice(0, 7)}` : ""}`
        : src
        ? `${src.htmlUrl?"GitHub":"Atlas"} · ${src.fullName} · ветка ${src.branch}${src.commit ? ` · ${src.commit.slice(0, 7)}` : ""}`
        : kind === "project"
          ? "Проект Atlas"
          : "Тестовые данные";

  const color = engine.color[i];
  const size = engine.sizeMul[i]!;
  const labelPref = engine.labelPref[i]!;

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="map-panel">
      <header className="flex shrink-0 items-start gap-3 px-5 pb-3 pt-4">
        <NodeBall kind={kind} color={color} size={44} />
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-[17px] font-bold leading-snug" data-testid="map-panel-title">
            {m.label[i]}
          </h2>
          <p className="text-sm text-muted">
            {style.title}
            {arch && (
              <span className={cx("ml-2 rounded-full px-2 py-[1px] text-[11px] font-semibold", meta?.inferred ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800")} data-testid="map-confidence">
                {meta?.inferred ? "предположение" : "подтверждено кодом"}
              </span>
            )}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Закрыть сведения" className="-mr-1.5 grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted hover:bg-brand-wash hover:text-ink">
          <RiCloseLine size={22} />
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[max(env(safe-area-inset-bottom),20px)]">
        {state && (
          <p className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: state.color }} aria-hidden />
            {state.title}
          </p>
        )}
        {meta?.description && <p className="mb-3 text-[15px] text-ink">{meta.description}</p>}

        <div className="flex flex-wrap gap-2">
          {open &&
            (open.external ? (
              <a
                href={open.href}
                target="_blank"
                rel="noreferrer"
                className={cx(
                  "inline-flex h-10 items-center gap-2 rounded-control px-4 text-sm font-semibold",
                  projectId && kind === "file" && !arch ? "border border-line hover:border-brand-soft hover:bg-brand-wash" : "bg-brand text-white hover:bg-brand-strong",
                )}
                data-testid="map-open"
              >
                <RiExternalLinkLine size={17} aria-hidden />
                {open.label}
              </a>
            ) : (
              <Link to={open.href} className="inline-flex h-10 items-center gap-2 rounded-control bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-strong" data-testid="map-open">
                {open.label}
              </Link>
            ))}
          {projectId && kind === "file" && !arch && (
            <Link to={codeHref(projectId, m.id[i]!.slice(m.id[i]!.indexOf("/") + 1))} className="inline-flex h-10 items-center gap-2 rounded-control bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-strong" data-testid="map-open-code">
              <RiCodeSSlashLine size={17} aria-hidden />
              Открыть код
            </Link>
          )}
          {projectId && path && (kind === "dir" || kind === "file") && (
            <Link to={`/tasks/new?project=${projectId}&file=${m.id[i]!.slice(m.id[i]!.indexOf("/") + 1)}`} className="inline-flex h-10 items-center gap-2 rounded-control border border-line px-4 text-sm font-semibold hover:border-brand-soft hover:bg-brand-wash" data-testid="map-new-task">
              <RiTaskLine size={17} aria-hidden />
              Создать задачу
            </Link>
          )}
          {projectId && path && (
            <Link to={`/projects/${projectId}/files`} className="inline-flex h-10 items-center gap-2 rounded-control border border-line px-4 text-sm font-semibold hover:border-brand-soft hover:bg-brand-wash">
              <RiNodeTree size={17} aria-hidden />
              Структура файлов
            </Link>
          )}
          <button type="button" onClick={() => onGo(i)} className="inline-flex h-10 items-center gap-2 rounded-control border border-line px-4 text-sm font-semibold hover:border-brand-soft hover:bg-brand-wash">
            <RiFocus3Line size={17} aria-hidden />
            Показать на карте
          </button>
        </div>

        <dl className="mt-4 divide-y divide-line border-y border-line">
          {parent >= 0 && (
            <Fact label="Родитель">
              <button type="button" onClick={() => onGo(parent)} className="inline-flex max-w-full items-center gap-2 text-left text-brand hover:underline" data-testid="map-parent">
                <NodeBall kind={m.kind[parent]!} color={engine.color[parent]} size={20} />
                <span className="truncate">{m.label[parent]}</span>
              </button>
            </Fact>
          )}
          <Fact label="Источник">{source}</Fact>
          {path && <Fact label={kind === "dir" ? "Папка" : "Файл"}>{path}</Fact>}
          {place && <Fact label={placeIsFile ? "Файл" : "Папка"}>{place}</Fact>}
          {arch && meta?.files !== undefined && meta.files > 0 && <Fact label="Код">{filesText(meta.files)}</Fact>}
          {meta?.size !== undefined && <Fact label="Размер">{bytes(meta.size)}</Fact>}
          {meta?.language && <Fact label="Язык">{meta.language}</Fact>}
          {m.count[i]! > 0 && (
            <Fact label="Внутри">
              {m.count[i]!.toLocaleString("ru-RU")} {kind === "group" ? "элементов" : "напрямую"}
              {m.below[i]! > m.count[i]! && `, всего ${m.below[i]!.toLocaleString("ru-RU")}`}
            </Fact>
          )}
          {meta?.serverType && <Fact label="Тип сервера">{SERVER[meta.serverType]}</Fact>}
          {meta?.provider && <Fact label="Провайдер">{meta.provider}</Fact>}
          {meta?.region && <Fact label="Регион">{meta.region}</Fact>}
          {meta?.environment && <Fact label="Окружение">{meta.environment}</Fact>}
        </dl>

        {detail && (arch || kind === "dir" || kind === "file") && detail(m.id[i]!, (id) => { const at = m.index.get(id); if (at !== undefined) onGo(at); })}

        {(children.length > 0 || (linked.length > 0 && !(arch && detail))) && (
          <section className="mt-4">
            <h3 className="mb-1.5 text-sm font-bold">{arch && detail ? "Внутри" : "Связанные элементы"}</h3>
            <ul data-testid="map-related">
              {(arch && detail ? [] : linked).map((l, n) => (
                <li key={`l${n}`}>
                  <button type="button" onClick={() => onGo(l.other)} className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-1.5 text-left text-sm hover:bg-brand-wash">
                    <NodeBall kind={m.kind[l.other]!} color={engine.color[l.other]} size={24} />
                    <span className="min-w-0 flex-1 truncate font-medium">{m.label[l.other]}</span>
                    <span className="shrink-0 text-xs text-muted">{l.out ? EDGES[l.kind].title : `← ${EDGES[l.kind].title}`}</span>
                  </button>
                </li>
              ))}
              {shown.map((c) => (
                <li key={c}>
                  <button type="button" onClick={() => onGo(c)} className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-1.5 text-left text-sm hover:bg-brand-wash">
                    <NodeBall kind={m.kind[c]!} color={engine.color[c]} size={24} />
                    <span className="min-w-0 flex-1 truncate font-medium">{m.label[c]}</span>
                    {m.count[c]! > 0 && <span className="shrink-0 text-xs text-muted">{m.count[c]!.toLocaleString("ru-RU")}</span>}
                  </button>
                </li>
              ))}
            </ul>
            {children.length > shown.length && (
              <button type="button" onClick={() => setAll(true)} className="mt-1 px-1.5 text-sm font-semibold text-brand hover:underline">
                Показать все ({children.length})
              </button>
            )}
          </section>
        )}

        <section className="mt-5">
          <h3 className="mb-2 text-sm font-bold">Внешний вид на карте</h3>
          <div role="radiogroup" aria-label="Цвет узла" className="flex flex-wrap gap-2">
            {MAP_COLORS.map((c) => {
              const on = (color ?? style.color) === c;
              return (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={COLOR_NAMES[c]}
                  title={COLOR_NAMES[c]}
                  onClick={() => onLook(i, { color: c === style.color ? null : c })}
                  className={cx("h-8 w-8 rounded-full ring-offset-2", on ? "ring-2 ring-brand" : "hover:ring-2 hover:ring-brand-tint")}
                  style={{ background: `radial-gradient(circle at 32% 28%, ${PALETTE[c][0]}, ${PALETTE[c][1]} 62%, ${PALETTE[c][2]})` }}
                  data-testid={`map-color-${c}`}
                />
              );
            })}
          </div>
          <label className="mt-3 block text-sm">
            <span className="mb-1 flex justify-between text-muted">
              <span>Размер</span>
              <span>{Math.round(size * 100)}%</span>
            </span>
            <input
              type="range"
              min={MAP_NODE_SIZE.min}
              max={MAP_NODE_SIZE.max}
              step={0.05}
              value={size}
              onChange={(e) => onLook(i, { size: Math.abs(Number(e.target.value) - 1) < 0.03 ? null : Number(e.target.value) })}
              className="w-full accent-brand"
              data-testid="map-size"
            />
          </label>
          <label className="mt-2 flex min-h-10 items-center gap-2.5 text-sm font-medium">
            <input type="checkbox" checked={labelPref !== 1} onChange={(e) => onLook(i, { label: e.target.checked ? null : false })} className="h-[18px] w-[18px] accent-brand" data-testid="map-label-toggle" />
            Показывать подпись
          </label>
          <button type="button" onClick={() => onResetNode(i)} className="mt-1 inline-flex min-h-10 items-center gap-2 text-sm font-semibold text-brand hover:underline" data-testid="map-reset-node">
            <RiArrowGoBackLine size={17} aria-hidden />
            Вернуть на исходное место
          </button>
          <p className="mt-2 text-xs text-muted">Вид узла меняет только вашу карту. Код, связи и права доступа остаются прежними.</p>
        </section>
      </div>
    </div>
  );
}

/** Animation and label settings of the map, and «Вернуть исходное расположение». */
export function MapSettingsPanel({ value, reduced, onChange, onReset, onClose }: { value: Required<Omit<MapSettings, "camera" | "cameraArch" | "layer">>; reduced: boolean; onChange: (s: MapSettings) => void; onReset: () => void; onClose: () => void }) {
  const [sure, setSure] = useState(false);
  const row = "flex min-h-11 items-center justify-between gap-3 text-sm font-medium";
  const moving = value.animations && !value.simplified && !reduced;
  return (
    <div className="w-[min(320px,calc(100vw-24px))] rounded-card border border-line bg-white p-4 shadow-[0_12px_40px_rgb(28_21_48/0.16)]" role="dialog" aria-label="Настройки карты" data-testid="map-settings">
      <div className="mb-1 flex items-center justify-between">
        <h2 className="text-[15px] font-bold">Настройки карты</h2>
        <button type="button" onClick={onClose} aria-label="Закрыть настройки" className="-mr-1 grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-brand-wash hover:text-ink">
          <RiCloseLine size={20} />
        </button>
      </div>
      <label className={row}>
        Анимации
        <input type="checkbox" checked={value.animations} onChange={(e) => onChange({ animations: e.target.checked })} className="h-[18px] w-[18px] accent-brand" data-testid="map-set-animations" />
      </label>
      {reduced && <p className="-mt-1 mb-1 text-xs text-muted">В системе включено «Уменьшение движения»: карта не двигается сама.</p>}
      <label className={cx("block py-1.5 text-sm", !moving && "opacity-50")}>
        <span className="mb-1 flex justify-between font-medium">
          Живое движение <span className="font-normal text-muted">{Math.round(value.intensity * 100)}%</span>
        </span>
        <input type="range" min={0} max={1} step={0.05} disabled={!moving} value={value.intensity} onChange={(e) => onChange({ intensity: Number(e.target.value) })} className="w-full accent-brand" data-testid="map-set-intensity" />
      </label>
      <label className={cx("block py-1.5 text-sm", !moving && "opacity-50")}>
        <span className="mb-1 flex justify-between font-medium">
          Скорость <span className="font-normal text-muted">×{value.speed.toFixed(1).replace(".", ",")}</span>
        </span>
        <input type="range" min={0.5} max={2} step={0.1} disabled={!moving} value={value.speed} onChange={(e) => onChange({ speed: Number(e.target.value) })} className="w-full accent-brand" data-testid="map-set-speed" />
      </label>
      <label className={row}>
        <span>
          Упрощённый режим
          <span className="block text-xs font-normal text-muted">Плоские узлы, меньше подписей, без движения</span>
        </span>
        <input type="checkbox" checked={value.simplified} onChange={(e) => onChange({ simplified: e.target.checked })} className="h-[18px] w-[18px] shrink-0 accent-brand" data-testid="map-set-simplified" />
      </label>
      <label className={row}>
        Подписи узлов
        <input type="checkbox" checked={value.labels} onChange={(e) => onChange({ labels: e.target.checked })} className="h-[18px] w-[18px] accent-brand" data-testid="map-set-labels" />
      </label>
      <div className="mt-2 border-t border-line pt-3">
        {sure ? (
          <div className="flex items-center gap-2">
            <Button
              variant="danger"
              className="h-10 flex-1 px-3 text-sm"
              onClick={() => {
                onReset();
                setSure(false);
              }}
              data-testid="map-reset-confirm"
            >
              Вернуть всё
            </Button>
            <Button variant="secondary" className="h-10 px-3 text-sm" onClick={() => setSure(false)}>
              Отмена
            </Button>
          </div>
        ) : (
          <Button variant="secondary" className="h-10 w-full px-3 text-sm" onClick={() => setSure(true)} data-testid="map-reset">
            Вернуть исходное расположение
          </Button>
        )}
        <p className="mt-2 text-xs text-muted">Узлы вернутся на свои места. Цвета, размеры и подписи останутся.</p>
      </div>
    </div>
  );
}
