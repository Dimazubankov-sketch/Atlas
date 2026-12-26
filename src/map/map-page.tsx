import {account} from "../cloud"
import { MAP_LAYERS, type MapDto, type MapLayer, type MapViewDto, type MapViewPatch, type ProjectDto } from "@atlas/shared";
import { RiArrowLeftSLine, RiInformationLine, RiNodeTree } from "@remixicon/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api, errorText } from "../api";
import { PageTitle } from "../pages";
import { Alert, Card } from "../ui";
import { AnalysisSummary, ArchDetail } from "./arch-panel";
import { FileContextPanel } from "../code/docs";
import { infraDemoMap, syntheticMap } from "./demo";
import { Spatial as MapView } from "./spatial";

import { local } from "../local";

export function Showcase() {
  const [layer, setLayer] = useState<MapLayer>("files");
  const dto = useMemo(() => local("GET", "/showcase?layer=" + layer, null) as MapDto, [layer]);
  return <MapView key={layer} dto={dto} view={{settings:{},nodes:{}}} save={()=>{}}
    header={<><Crumb to="/projects" title="Atlas" note="Пример карты" />
      <LayerSwitch layer={layer} busy={false} onChange={setLayer}/></>} />;
}

interface MapResponse {
  map: MapDto;
  view: MapViewDto;
}

/** Where the person is, over the map: back to the project, its name. */
function Crumb({ to, title, note }: { to: string; title: string; note?: string }) {
  return (
    <Link to={to} className="flex h-11 min-w-0 items-center gap-1 rounded-full border border-line bg-white/95 pl-2 pr-4 shadow-card backdrop-blur hover:border-brand-soft" data-testid="map-back">
      <RiArrowLeftSLine size={22} className="shrink-0 text-muted" aria-hidden />
      <span className="min-w-0">
        <span className="block truncate text-sm font-bold leading-tight">{title}</span>
        <span className="block truncate text-[11px] font-medium leading-tight text-muted">{note ?? "Карта проекта"}</span>
      </span>
    </Link>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto w-full max-w-[560px] px-4 py-10 md:py-16">{children}</div>;
}

const LAYER_KEY = "atlas:map-layer";
const LAYER_TITLE: Record<MapLayer, string> = { files: "Файлы", architecture: "Архитектура" };
const isLayer = (v: string | null): v is MapLayer => !!v && (MAP_LAYERS as readonly string[]).includes(v);
/** The layer a person looked at last on this device (the address wins over it). */
function lastLayer(): MapLayer {
  try {
    const v = window.localStorage.getItem(LAYER_KEY);
    return isLayer(v) ? v : "files";
  } catch {
    return "files"; // storage is closed to an embedded page in some browsers
  }
}

/** Files or architecture: two models of the same project, one map. */
function LayerSwitch({ layer, onChange, busy }: { layer: MapLayer; onChange: (l: MapLayer) => void; busy: boolean }) {
  return (
    <div role="tablist" aria-label="Слой карты" className="flex h-11 shrink-0 items-center rounded-full border border-line bg-white/95 p-1 shadow-card backdrop-blur" data-testid="map-layers">
      {MAP_LAYERS.map((l) => (
        <button
          key={l}
          type="button"
          role="tab"
          aria-selected={layer === l}
          onClick={() => onChange(l)}
          className={`h-9 rounded-full px-3 text-sm font-semibold ${layer === l ? "bg-brand text-white" : "text-muted hover:text-ink"}`}
          data-testid={`map-layer-${l}`}
        >
          {LAYER_TITLE[l]}
          {l === "architecture" && busy && <span className="ml-1.5 inline-block h-2 w-2 animate-pulse rounded-full bg-amber-400 align-middle" aria-label="идёт анализ" />}
        </button>
      ))}
    </div>
  );
}

/**
 * The map of one project in one of its two layers: the files (repositories, folders and files as they are) or the
 * architecture code analysis found in them (stage 4). Each layer keeps this person's own arrangement.
 */
export function ProjectMapPage() {
  const id = useParams().id!;
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const asked = params.get("layer");
  const [layer, setLayerState] = useState<MapLayer>(() => (isLayer(asked) ? asked : lastLayer()));
  // A link that names a layer (from the panel of the other one) switches to it.
  useEffect(() => {
    if (isLayer(asked) && asked !== layer) setLayerState(asked);
  }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps
  const setLayer = (l: MapLayer) => {
    setLayerState(l);
    try {
      window.localStorage.setItem(LAYER_KEY, l);
    } catch {
      // not remembered, nothing else changes
    }
    setParams(l === "files" ? {} : { layer: l }, { replace: true });
  };
  const focus = params.get("focus");
  const [info, setInfo] = useState(false);
  const key = ["projects", id, "map", layer];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api<MapResponse>("GET", `/projects/${id}/map?layer=${layer}`),
    // While an import or the analysis runs the map follows it.
    refetchInterval: (s) => (s.state.data?.map.sources.some((x) => x.status === "importing") || s.state.data?.map.analysis?.some((a) => a.status === "running") ? 2000 : false),
    structuralSharing: (prev, next) => {
      // The same model keeps the same object, so the map is not rebuilt (and the camera not moved) by a refetch.
      const a = prev as MapResponse | undefined, b = next as MapResponse;
      return a && JSON.stringify(a.map) === JSON.stringify(b.map) ? { map: a.map, view: b.view } : b;
    },
  });
  const [failed, setFailed] = useState<unknown>(null);
  const save = useMutation({
    // Sent as the person leaves the page too (the last moved node, the camera): it must not be cut off.
    mutationFn: (patch: MapViewPatch) => api<{ view: MapViewDto }>("PATCH", `/projects/${id}/map/view`, patch, { keepalive: true }),
    onSuccess: (r) => {
      setFailed(null);
      // Keep both layers' caches in step: they share one stored view.
      for (const l of MAP_LAYERS) qc.setQueryData<MapResponse>(["projects", id, "map", l], (old) => old && { map: old.map, view: r.view });
    },
    onError: setFailed,
  });

  if (q.isPending) return <Centered><p className="text-muted">Загрузка карты…</p></Centered>;
  if (q.isError) return <Centered><Alert>{errorText(q.error)}</Alert></Centered>;
  const { map, view } = q.data;
  const importing = map.sources.some((s) => s.status === "importing");
  const analysis = map.analysis ?? [];
  const analysing = analysis.some((a) => a.status === "running");
  const empty = map.nodes.length <= 1 + map.sources.length;

  if (empty && layer === "architecture" && map.sources.length > 0 && !importing) {
    // The repository is there, its architecture is not (yet): say what is going on, offer the files.
    return (
      <Centered>
        <Link to={`/projects/${id}`} className="text-sm font-semibold text-muted hover:text-brand">
          ← {map.project.name}
        </Link>
        <div className="mt-4">
          <Card>
            <div className="flex flex-col items-center py-6 text-center" data-testid="arch-empty">
              <span className="grid h-14 w-14 place-items-center rounded-full bg-brand-wash text-brand">
                <RiNodeTree size={28} aria-hidden />
              </span>
              <h1 className="mt-4 text-xl font-bold">{analysing ? "Идёт анализ кода" : "Архитектура ещё не построена"}</h1>
              <p className="mt-2 max-w-sm text-[15px] text-muted">
                {analysing ? "Atlas читает код репозитория: манифесты, импорты, маршруты. Карта появится здесь сама." : "Архитектура строится из кода при импорте. Обновите данные репозитория на странице проекта, и она появится."}
              </p>
              <div className="mt-4 w-full max-w-sm text-left">{analysis.map((a) => <AnalysisSummary key={a.source} a={a} />)}</div>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <button type="button" onClick={() => setLayer("files")} className="inline-flex h-11 items-center rounded-control bg-brand px-5 text-[15px] font-semibold text-white hover:bg-brand-strong" data-testid="arch-empty-files">
                  Карта файлов
                </button>
                <Link to={`/projects/${id}`} className="inline-flex h-11 items-center rounded-control border border-line px-5 text-[15px] font-semibold hover:bg-brand-wash">
                  К проекту
                </Link>
              </div>
            </div>
          </Card>
        </div>
      </Centered>
    );
  }

  if (empty) {
    // Nothing to draw yet: say why and what to do, instead of a lonely node.
    return (
      <Centered>
        <Link to={`/projects/${id}`} className="text-sm font-semibold text-muted hover:text-brand">
          ← {map.project.name}
        </Link>
        <div className="mt-4">
          <Card>
            <div className="flex flex-col items-center py-6 text-center" data-testid="map-empty">
              <span className="grid h-14 w-14 place-items-center rounded-full bg-brand-wash text-brand">
                <RiNodeTree size={28} aria-hidden />
              </span>
              <h1 className="mt-4 text-xl font-bold">{importing ? "Идёт импорт репозитория" : "Карте пока нечего показать"}</h1>
              <p className="mt-2 max-w-sm text-[15px] text-muted">
                {importing
                  ? "Карта появится, как только структура репозитория будет прочитана."
                  : map.sources.length
                    ? "В репозитории проекта нет файлов или импорт не удался. Обновите данные на странице проекта."
                    : "Карта строится из настоящей структуры репозитория. Подключите репозиторий, и она появится здесь."}
              </p>
              <Link
                to={account||map.sources.length ? `/projects/${id}` : `/projects/${id}/import`}
                className="mt-5 inline-flex h-11 items-center rounded-control bg-brand px-5 text-[15px] font-semibold text-white shadow-[0_6px_16px_rgb(117_36_245/0.28)] hover:bg-brand-strong"
              >
                {map.sources.length ? "К проекту" : "Подключить репозиторий"}
              </Link>
            </div>
          </Card>
        </div>
      </Centered>
    );
  }

  const stale = layer === "architecture" && analysis.some((a) => a.stats && !a.current);
  const note = layer === "architecture" ? (analysing ? "Архитектура · идёт анализ" : stale ? "Архитектура · по предыдущему коммиту" : "Архитектура из кода") : map.sources.some((s) => s.truncated) ? "Карта проекта · показана часть репозитория" : undefined;
  return (
    <>
      <MapView
        key={layer}
        dto={map}
        view={view}
        save={save.mutate}
        projectId={id}
        focusId={focus}
        detail={(nodeId, go) => (nodeId.startsWith("atlas:arch/") ? <ArchDetail projectId={id} nodeId={nodeId} onGo={go} /> : <FileContextPanel projectId={id} nodeId={nodeId} />)}
        header={
          <>
            <Crumb to={`/projects/${id}`} title={map.project.name} note={note} />
            <LayerSwitch layer={layer} onChange={setLayer} busy={analysing} />
            {layer === "architecture" && (
              <button type="button" onClick={() => setInfo((v) => !v)} aria-label="Об анализе кода" aria-expanded={info} className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-line bg-white/95 text-muted shadow-card hover:text-ink" data-testid="arch-info">
                <RiInformationLine size={20} />
              </button>
            )}
          </>
        }
      />
      {info && layer === "architecture" && (
        <div className="absolute left-3 top-[68px] z-20 w-[min(360px,calc(100vw-24px))] rounded-card border border-line bg-white p-4 shadow-[0_12px_40px_rgb(28_21_48/0.16)]" role="dialog" aria-label="Анализ кода" data-testid="arch-info-panel">
          <h2 className="mb-2 text-[15px] font-bold">Анализ кода</h2>
          <div className="space-y-3">{analysis.map((a) => <AnalysisSummary key={a.source} a={a} />)}</div>
          <p className="mt-3 border-t border-line pt-3 text-xs text-muted">
            Сплошные связи — факты из кода: импорт, маршрут и вызов с одним адресом, подключение драйвера базы. Точечные — выводы анализа, они помечены «предположение». В аккаунте Atlas файлы хранятся в коммитах. Карта показывает основную ветку.
          </p>
        </div>
      )}
      {failed != null && (
        <div className="pointer-events-none absolute inset-x-0 top-16 z-20 flex justify-center px-3">
          <div className="pointer-events-auto max-w-md" data-testid="map-save-error">
            <Alert>Не удалось сохранить вид карты. {errorText(failed)}</Alert>
          </div>
        </div>
      )}
    </>
  );
}

/** «Карта» in the main menu: the projects whose map can be opened. */
export function MapIndexPage() {
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api<{ projects: ProjectDto[] }>("GET", "/projects").then((r) => r.projects) });
  return (
    <>
      <PageTitle title="Карта" subtitle="Живая карта проекта: репозитории, папки и файлы, как они связаны на самом деле." />
      {projects.isError && <Alert>{errorText(projects.error)}</Alert>}
      {projects.data?.length === 0 && (
        <Card>
          <p className="text-[15px] text-muted">
            Проектов пока нет.{" "}
            <Link to="/projects/new" className="font-semibold text-brand hover:underline">
              Создайте первый
            </Link>{" "}
            и подключите репозиторий: карта строится из его структуры.
          </p>
        </Card>
      )}
      <ul className="grid gap-4 sm:grid-cols-2" data-testid="map-projects">
        {projects.data?.map((p) => {
          const ready = !!p.source && p.source.fileCount + p.source.dirCount > 0;
          return (
            <li key={p.id}>
              <Link to={ready ? `/projects/${p.id}/map` : p.source ? `/projects/${p.id}` : `/projects/${p.id}/import`} className="flex h-full items-center gap-4 rounded-card border border-line bg-white p-5 shadow-card hover:border-brand-soft">
                <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-full ${ready ? "bg-linear-to-br from-brand-soft to-brand text-white" : "bg-brand-wash text-faint"}`}>
                  <RiNodeTree size={24} aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[17px] font-bold">{p.name}</span>
                  <span className="block truncate text-sm text-muted">
                    {ready ? `${p.source!.fullName} · ${(p.source!.fileCount + p.source!.dirCount).toLocaleString("ru-RU")} узлов` : p.source ? "Импорт ещё не завершён" : "Репозиторий не подключён"}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}

const DEMOS = {
  infra: { title: "Инфраструктура (все виды узлов)", make: () => infraDemoMap() },
  small: { title: "Малый: 60 файлов", make: () => syntheticMap({ files: 60, seed: 11 }) },
  medium: { title: "Средний: 1 500 файлов", make: () => syntheticMap({ files: 1500, seed: 7 }) },
  large: { title: "Большой: 20 000 файлов", make: () => syntheticMap({ files: 20_000, seed: 5, wide: 2500 }) },
  huge: { title: "Очень большой: 50 000 файлов", make: () => syntheticMap({ files: 50_000, seed: 3, wide: 3000 }) },
  links: { title: "Много связей: 3 000 файлов, 4 000 связей", make: () => syntheticMap({ files: 3000, seed: 9, links: 4000 }) },
} as const;

/**
 * TEST DATA ONLY. The engine on synthetic projects and on every node kind, for measurements and for looking at what
 * is not connected to real data yet. Not linked from the menu; built in only in development or with VITE_MAP_DEMO.
 */
export function MapDemoPage() {
  const initial = new URLSearchParams(window.location.search).get("set");
  const [set, setSet] = useState<keyof typeof DEMOS>(initial && initial in DEMOS ? (initial as keyof typeof DEMOS) : "infra");
  const dto = useMemo(() => DEMOS[set].make(), [set]);
  const view = useMemo<MapViewDto>(() => ({ settings: {}, nodes: {} }), [dto]);
  return (
    <MapView
      key={set}
      dto={dto}
      view={view}
      save={() => undefined}
      header={
        <label className="flex h-11 items-center gap-2 rounded-full border border-amber-300 bg-amber-50 pl-4 pr-2 text-sm font-semibold text-amber-900 shadow-card" data-testid="map-demo-banner">
          Тестовые данные
          <select value={set} onChange={(e) => setSet(e.target.value as keyof typeof DEMOS)} className="h-8 max-w-[46vw] rounded-full border border-amber-300 bg-white px-2 text-sm font-medium text-ink" aria-label="Набор тестовых данных" data-testid="map-demo-set">
            {Object.entries(DEMOS).map(([k, d]) => (
              <option key={k} value={k}>
                {d.title}
              </option>
            ))}
          </select>
        </label>
      }
    />
  );
}
