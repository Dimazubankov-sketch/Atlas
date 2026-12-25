import type { MapColor, MapEdgeKind, MapNodeKind, MapNodeState } from "@atlas/shared";

// How the map looks: the palette, what each kind of node is called and drawn with. Shared by the canvas renderer
// and the panel, so a node has the same colour and icon in both.

/** [light, base, deep]: the highlight, the body and the rim of a ball. */
export const PALETTE: Record<MapColor, [string, string, string]> = {
  violet: ["#A974FB", "#7524F5", "#5F14D9"],
  lavender: ["#DCC4FD", "#B985F8", "#9C60F1"],
  plum: ["#CB96EC", "#9B4FD0", "#7C36B0"],
  indigo: ["#98A2FB", "#5B63EA", "#454CCB"],
  blue: ["#96C9FB", "#4A97EC", "#3079D0"],
  teal: ["#84DED3", "#2FB5A6", "#1F968A"],
  green: ["#97E0AF", "#3FB96B", "#2B9955"],
  amber: ["#F9D595", "#EFA93A", "#D28C20"],
  rose: ["#F8B1CA", "#EB6C98", "#D04E7D"],
  graphite: ["#F1ECFA", "#CFC6E6", "#AEA3CD"],
};

export const COLOR_NAMES: Record<MapColor, string> = {
  violet: "Фиолетовый",
  lavender: "Лавандовый",
  plum: "Сливовый",
  indigo: "Индиго",
  blue: "Голубой",
  teal: "Бирюзовый",
  green: "Зелёный",
  amber: "Янтарный",
  rose: "Розовый",
  graphite: "Серый",
};

interface KindStyle {
  /** Именительный падеж, с заглавной: «Папка». */
  title: string;
  color: MapColor;
  /** Stroke path on a 24 × 24 grid (round caps and joins). */
  icon: string;
}

export const KINDS: Record<MapNodeKind, KindStyle> = {
  project: { title: "Проект", color: "violet", icon: "M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M12 9V5.5 M9.6 13.8L6.2 17 M14.4 13.8l3.4 3.2 M13.5 4a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z M6.5 18.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z M20.5 18.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z" },
  source: { title: "Репозиторий", color: "indigo", icon: "M6 3v12 M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M18 9a9 9 0 0 1-9 9" },
  dir: { title: "Папка", color: "lavender", icon: "M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z" },
  file: { title: "Файл", color: "graphite", icon: "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z M14 2v4a2 2 0 0 0 2 2h4" },
  submodule: { title: "Подмодуль", color: "plum", icon: "M21 8l-9-5-9 5v8l9 5 9-5z M3 8l9 5 9-5 M12 13v8" },
  group: { title: "Группа", color: "graphite", icon: "M5.5 12h.01 M12 12h.01 M18.5 12h.01" },
  app: { title: "Приложение", color: "violet", icon: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M2 9h20 M6 6.5h.01 M9.5 6.5h.01" },
  service: { title: "Сервис", color: "plum", icon: "M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M12 2v3 M12 19v3 M4.9 4.9L7 7 M17 17l2.1 2.1 M2 12h3 M19 12h3 M4.9 19.1L7 17 M17 7l2.1-2.1" },
  package: { title: "Пакет", color: "indigo", icon: "M21 8l-9-5-9 5v8l9 5 9-5z M3 8l9 5 9-5 M12 13v8 M7.5 5.5l9 5" },
  module: { title: "Модуль", color: "lavender", icon: "M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z" },
  database: { title: "База данных", color: "teal", icon: "M21 5c0 1.7-4 3-9 3S3 6.7 3 5s4-3 9-3 9 1.3 9 3z M3 5v14c0 1.7 4 3 9 3s9-1.3 9-3V5 M3 12c0 1.7 4 3 9 3s9-1.3 9-3" },
  api: { title: "API", color: "amber", icon: "M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5a2 2 0 0 0 2 2h1 M16 21h1a2 2 0 0 0 2-2v-5a2 2 0 0 1 2-2 2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1" },
  server: { title: "Сервер", color: "indigo", icon: "M4 2.5h16a2 2 0 0 1 2 2v3.5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4.5a2 2 0 0 1 2-2z M4 13.5h16a2 2 0 0 1 2 2V19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-3.5a2 2 0 0 1 2-2z M6 6.3h.01 M6 17.3h.01" },
  environment: { title: "Окружение", color: "blue", icon: "M12 2l10 5-10 5L2 7z M2 12l10 5 10-5 M2 17l10 5 10-5" },
  deployment: { title: "Развёртывание", color: "green", icon: "M12 16V4 M7 9l5-5 5 5 M4 20h16" },
  doc: { title: "Документ", color: "blue", icon: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20V2H6.5A2.5 2.5 0 0 0 4 4.5z M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5" },
};

/** Relations other than containment: what they are called and how their line is drawn. */
export const EDGES: Record<Exclude<MapEdgeKind, "contains">, { title: string; color: string; dash: number[] }> = {
  runs_on: { title: "работает на", color: "#5B63EA", dash: [6, 5] },
  calls_api: { title: "вызывает API", color: "#EFA93A", dash: [2, 4] },
  uses_database: { title: "использует базу", color: "#2FB5A6", dash: [8, 4] },
  network: { title: "сетевое соединение", color: "#A9A1C4", dash: [1, 5] },
  depends_on: { title: "зависит от", color: "#B985F8", dash: [5, 5] },
};

export const STATES: Record<MapNodeState, { title: string; color: string } | null> = {
  ok: null,
  busy: { title: "Идёт импорт", color: "#EFA93A" },
  warn: { title: "Требует внимания", color: "#EFA93A" },
  error: { title: "Ошибка", color: "#D92D4B" },
  unknown: { title: "Состояние неизвестно", color: "#A9A2BD" },
};

export const LEVELS = ["Общий уровень", "Средний уровень", "Подробный уровень"] as const;
