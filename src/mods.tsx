import { useState } from "react";
import { Card, Button } from "./ui";
const defaults = {
  theme: "dark",
  compact: false,
  lowMotion: false,
  flat: false,
  focus: false,
};
const key = "atlas.display.v1";
const system = matchMedia("(prefers-color-scheme: dark)");
system.addEventListener("change", () => apply(load()));
function apply(p: typeof defaults) {
  for (const [k, v] of Object.entries(p))
    document.documentElement.dataset[k] = String(
      k === "theme" && v === "auto" ? (system.matches ? "dark" : "light") : v,
    );
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute(
      "content",
      document.documentElement.dataset.theme === "dark" ? "#1b1923" : "#ffffff",
    );
}
function load() {
  try {
    return {
      ...defaults,
      ...JSON.parse(localStorage.getItem(key) || "{}"),
    } as typeof defaults;
  } catch {
    return defaults;
  }
}
apply(load());
export function changeTheme(theme:string){
 const p={...load(),theme}
 localStorage.setItem(key,JSON.stringify(p))
 apply(p)
}
export function Mods() {
  const [mods, set] = useState(load);
  const save = (p: typeof defaults) => {
    localStorage.setItem(key, JSON.stringify(p));
    apply(p);
    set(p);
  };
  return (
    <div className="grid gap-5">
      <h1 className="text-2xl font-extrabold">Моды и оформление</h1>
      <Card
        title="Тема"
        description="Настройки сохраняются на этом устройстве."
      >
        <div className="flex flex-wrap gap-2">
          {[
            ["light", "Светлая"],
            ["dark", "Тёмная"],
            ["auto", "Системная"],
          ].map(([theme, label]) => (
            <Button
              key={theme}
              variant={mods.theme === theme ? "primary" : "secondary"}
              onClick={() => save({ ...mods, theme: theme! })}
            >
              {label}
            </Button>
          ))}
        </div>
      </Card>
      <Card title="Встроенные моды">
        {(
          [
            [
              "compact",
              "Компактная лента",
              "Уменьшить отступы в карточках проектов",
            ],
            ["focus", "Только Atlas", "Скрыть подборку GitHub на главной"],
            [
              "flat",
              "Простая карта",
              "Однотонные узлы без свечения и звёздной пыли",
            ],
            [
              "lowMotion",
              "Меньше движения",
              "Отключить анимацию меню и переходы",
            ],
          ] as const
        ).map(([k, name, desc]) => (
          <label
            className="flex items-center gap-5 py-4 border-b border-line cursor-pointer"
            key={k}
          >
            <span className="flex-1">
              <b>{name}</b>
              <span className="block text-sm text-muted">{desc}</span>
            </span>
            <input
              type="checkbox"
              className="size-5 accent-brand"
              checked={mods[k]}
              onChange={() => save({ ...mods, [k]: !mods[k] })}
            />
          </label>
        ))}
      </Card>
      <Button variant="secondary" onClick={() => save(defaults)}>
        Восстановить настройки
      </Button>
    </div>
  );
}
