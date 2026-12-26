import { useState } from "react";
import { sceneSchema, type Scene } from "../../shared/studio";
import type { MapDto } from "@atlas/shared";
export type Controls = {
  epoch: number;
  record: (action: { undo: () => void; redo: () => void }) => void;
  tools: React.ReactNode;
  editor?: (id: string) => void;
  scene?: Scene;
  save: (scene: Scene) => void;
};
function curve(k: number) {
  return JSON.stringify(
    Array.from({ length: 36 }, (_, i) => {
      const t = (i * Math.PI) / 18;
      return [
        0.23 * Math.cos(t),
        0.18 * Math.sin(t * (k + 1)),
        0.09 * Math.sin(t),
      ].map((x) => +x.toFixed(3));
    }),
  );
}
export function Animation({
  studio,
  dto,
  selected,
  capture,
  close,
}: {
  studio: Controls;
  dto: MapDto;
  selected?: string;
  capture: () => Scene["camera"];
  close: () => void;
}) {
  const [ids, choose] = useState(selected ? [selected] : []),
    [path, set] = useState(curve(0)),
    [seconds, time] = useState(6),
    [err, fail] = useState(""),
    [q, search] = useState("");
  const scene = studio.scene ?? { tracks: [] };
  function apply(s: Scene) {
    const result = sceneSchema.safeParse(s);
    if (!result.success) {
      fail("Проверь параметры движения и камеры");
      return;
    }
    studio.save(result.data);
    close();
  }
  return (
    <details className="text-sm mb-4">
      <summary className="cursor-pointer font-bold py-2">
        Анимация и камера
      </summary>
      <div className="grid gap-3 py-2">
        <button
          className="glass p-3"
          onClick={() => apply({ ...scene, camera: capture() })}
        >
          Запомнить текущий ракурс
        </button>
        {scene.camera && (
          <button onClick={() => apply({ tracks: scene.tracks })}>
            Забыть ракурс
          </button>
        )}
        {scene.tracks.map((t, i) => (
          <button
            key={i}
            className="text-left"
            onClick={() =>
              apply({ ...scene, tracks: scene.tracks.filter((x) => x !== t) })
            }
          >
            Убрать движение {i + 1} · {t.ids.length} узл. · {t.seconds} с ×
          </button>
        ))}
        <input
          className="p-2 border border-line rounded-xl"
          placeholder="Найти узлы для группы"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        <div className="max-h-32 overflow-y-auto">
          {dto.nodes
            .filter((n) => n[3].toLowerCase().includes(q.toLowerCase()))
            .slice(0, 150)
            .map(([id, , , title]) => (
              <label key={id} className="flex gap-2 py-1 break-all">
                <input
                  type="checkbox"
                  checked={ids.includes(id)}
                  onChange={(e) =>
                    choose(
                      e.target.checked
                        ? [...ids, id]
                        : ids.filter((x) => x !== id),
                    )
                  }
                />
                {title}
              </label>
            ))}
        </div>
        <div className="flex gap-2">
          <button className="glass py-2 px-3" onClick={() => set(curve(0))}>
            Орбита
          </button>
          <button className="glass py-2 px-3" onClick={() => set(curve(1))}>
            Восьмёрка
          </button>
        </div>
        <label>
          Цикл · {seconds} с
          <input
            className="w-full"
            type="range"
            min={1}
            max={60}
            value={seconds}
            onChange={(e) => time(+e.target.value)}
          />
        </label>
        <details>
          <summary>Свои точки [x, y, z]</summary>
          <p>
            От 2 до 256 смещений в радиусах карты, от −2 до 2 по каждой оси.
          </p>
          <textarea
            className="w-full h-28 font-mono"
            value={path}
            onChange={(e) => set(e.target.value)}
          />
        </details>
        {err}
        <button
          className="bg-brand rounded-full text-white p-3 disabled:opacity-50"
          disabled={!ids.length}
          onClick={() => {
            try {
              apply({
                ...scene,
                tracks: [
                  ...scene.tracks
                    .map((t) => ({
                      ...t,
                      ids: t.ids.filter((id) => !ids.includes(id)),
                    }))
                    .filter((t) => t.ids.length),
                  { ids, seconds, points: JSON.parse(path) },
                ],
              });
            } catch {
              fail("Проверь JSON траектории");
            }
          }}
        >
          Применить · {ids.length}
        </button>
      </div>
    </details>
  );
}
