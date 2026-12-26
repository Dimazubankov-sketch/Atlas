import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { cloud } from "./cloud";
import { ProjectFrame } from "./project-pages";
import { Button } from "./ui";
import { materialsSchema, type Materials } from "../shared/studio";
import type { MapDto } from "@atlas/shared";
import { Spatial } from "./map/spatial";
import { download } from "./history";
function Files({
  data,
  remove,
}: {
  data: Materials;
  remove?: (i: number) => void;
}) {
  return (
    <>
      {data.files.map((f, i) => (
        <div
          key={i}
          className="flex gap-2 rounded-xl border border-line p-3 items-center"
        >
          <a
            className="text-brand break-all flex-1"
            download={f.name}
            href={"data:application/octet-stream;base64," + f.data}
          >
            ↓ {f.name}
          </a>
          {remove && <button onClick={() => remove(i)}>Убрать</button>}
        </div>
      ))}
    </>
  );
}
export function MaterialsPage() {
  const { id = "" } = useParams(),
    path = "/projects/" + id + "/materials";
  const q = useQuery<Materials>({
    queryKey: ["materials", id],
    queryFn: () => cloud(path),
  });
  const [draft, set] = useState<Materials>(),
    [message, say] = useState(""),
    [busy, wait] = useState(false);
  const data = draft ?? q.data;
  function change(v: Materials) {
    set(v);
    say("");
  }
  return (
    <ProjectFrame id={id}>
      {(p) =>
        !data ? (
          <p>{q.isError ? "Не удалось открыть материалы" : "Загрузка…"}</p>
        ) : (
          <section className="grid gap-4 max-w-2xl">
            <h2 className="font-bold text-xl">Инструкция и файлы</h2>
            <p className="text-muted text-sm">
              {p.visibility === "public"
                ? "После сохранения материалы доступны всем в ленте."
                : "Материалы станут доступны после открытия проекта."}{" "}
              Блокнот останется личным. Не прикладывай ключи и пароли.
            </p>
            <textarea
              className="border border-line rounded-2xl p-4 min-h-52"
              aria-label="Инструкция"
              maxLength={30000}
              value={data.guide}
              placeholder="Для чего нужен проект? Как установить и запустить его?"
              onChange={(e) => change({ ...data, guide: e.target.value })}
            />
            <Files
              data={data}
              remove={(i) =>
                change({ ...data, files: data.files.filter((_, j) => i !== j) })
              }
            />
            <label className="border border-dashed border-brand text-brand rounded-2xl p-4 cursor-pointer text-sm">
              ＋ Прикрепить SKILL.md, ZIP или другие файлы · до 600 КБ суммарно
              <input
                type="file"
                multiple
                className="sr-only"
                disabled={busy}
                onChange={async (e) => {
                  const list = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  wait(true);
                  try {
                    if (list.reduce((s, f) => s + f.size, 0) > 600000)
                      throw Error();
                    const files = [...data.files];
                    for (const f of list) {
                      let bytes = "";
                      for (const v of new Uint8Array(await f.arrayBuffer()))
                        bytes += String.fromCharCode(v);
                      files.push({ name: f.name, data: btoa(bytes) });
                    }
                    change(materialsSchema.parse({ ...data, files }));
                  } catch {
                    say(
                      "Проверь имена и лимит в 16 файлов общим размером до 600 КБ.",
                    );
                  } finally {
                    wait(false);
                  }
                }}
              />
            </label>
            <Button
              disabled={busy}
              onClick={async () => {
                wait(true);
                try {
                  await cloud(path, data);
                  await q.refetch();
                  say("Сохранено");
                } catch {
                  say("Ошибка сохранения");
                } finally {
                  wait(false);
                }
              }}
            >
              Сохранить материалы
            </Button>
            {message}
            {p.visibility === "public" && (
              <Link to={"/public/" + id} className="text-brand">
                Посмотреть страницу проекта →
              </Link>
            )}
          </section>
        )
      }
    </ProjectFrame>
  );
}
type Page = {
  name: string;
  description: string;
  materials: Materials;
  map: MapDto | null;
};
export function PublicProject() {
  const { id } = useParams(),
    [open, toggle] = useState(false),
    [err, fail] = useState("");
  const q = useQuery<Page>({
    queryKey: ["public-project", id],
    queryFn: () => cloud("/public-project?id=" + id),
    gcTime: 0,
    retry: false,
  });
  const d = q.data;
  if (!d || q.isError)
    return <p>{q.isError ? "Проект закрыт или недоступен" : "Загрузка…"}</p>;
  if (open && d.map)
    return (
      <div data-testid="map-main" className="absolute inset-0">
        <Spatial
          dto={d.map}
          view={{ nodes: {}, settings: {} }}
          save={() => {}}
          header={
            <button
              className="glass p-3 truncate"
              onClick={() => toggle(false)}
            >
              ‹　{d.name}
            </button>
          }
        />
      </div>
    );
  return (
    <article className="grid gap-4 max-w-2xl">
      <Link className="text-brand text-sm" to="/">
        ‹ В ленту
      </Link>
      <h1 className="text-3xl font-bold break-words">{d.name}</h1>
      <p className="text-muted break-words">{d.description}</p>
      {d.map && (
        <div className="flex gap-3 flex-wrap">
          <Button onClick={() => toggle(true)}>Открыть карту</Button>
          <Button
            variant="secondary"
            onClick={() =>
              download("/public-zip?id=" + id, d.name + ".zip").catch(() =>
                fail("Загрузка недоступна"),
              )
            }
          >
            Скачать ZIP
          </Button>
        </div>
      )}
      {err}
      {d.materials.guide && (
        <>
          <h2 className="font-bold text-xl mt-5">Инструкция</h2>
          <p className="whitespace-pre-wrap break-words leading-7">
            {d.materials.guide}
          </p>
        </>
      )}
      {!!d.materials.files.length && (
        <>
          <h2 className="font-bold text-xl mt-5">Файлы автора</h2>
          <Files data={d.materials} />
          <small>
            Проверь содержимое перед запуском или подключением к ИИ.
          </small>
        </>
      )}
    </article>
  );
}
