import { download } from "./history";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams, Link } from "react-router-dom";
import { ProjectFrame } from "./project-pages";
import { cloud } from "./cloud";
import { Alert, Button, Card, Field } from "./ui";
interface Release {
  id: string;
  sha: string;
  stamp: number;
  ms: number;
  count: number;
  dir: string;
}
type State = {
  staged?: Release;
  live?: string;
  main?: string;
  limit: number | null;
  used: number;
  domain?: string;
  releases: Release[];
};
export function ReleasePage() {
  const { id } = useParams(),
    path = "/projects/" + id;
  const {
    data: d,
    refetch,
    isError,
  } = useQuery<State>({
    queryKey: ["projects", id, "release"],
    queryFn: () => cloud(path + "/release"),
  });
  const [error, set] = useState(""),
    [busy, wait] = useState(false);
  async function act(action: string, opts: object = {}) {
    wait(true);
    set("");
    try {
      await cloud(path + "/release", { action, ...opts });
      await refetch();
    } catch (e) {
      set(String(e));
    } finally {
      wait(false);
    }
  }
  if (!d) return <p>{isError ? "Не удалось загрузить версии" : "Загрузка…"}</p>;
  const live = d.releases.find((r) => r.id === d.live);
  return (
    <ProjectFrame id={id!}>
      {() => (
        <fieldset disabled={busy} className="grid min-w-0 gap-4">
          {error && <Alert>{error}</Alert>}
          <Card
            title={
              live
                ? "Опубликована версия " + live.sha.slice(0, 8)
                : "Тестовый сайт"
            }
            description="Статические файлы из dist, build, out или корня с index.html. Используй относительные пути. Ссылка доступна в пределах тестовой среды Atlas."
          >
            <div className="flex flex-wrap items-center gap-4">
              {live && (
                <>
                  <a
                    className="font-bold text-brand"
                    target="_blank"
                    rel="noreferrer"
                    href={"/published/" + id + "/"}
                  >
                    Открыть сайт ↗
                  </a>
                  <button className="text-danger" onClick={() => act("stop")}>
                    Остановить
                  </button>
                </>
              )}
              {d.main ? (
                live?.sha === d.main ? (
                  <span>Версия совпадает с main</span>
                ) : d.staged?.sha === d.main ? (
                  <Button
                    loading={busy}
                    onClick={() => act("promote", { id: d.staged?.id })}
                  >
                    Опубликовать {d.main.slice(0, 8)}
                  </Button>
                ) : (
                  <Button
                    loading={busy}
                    onClick={() => act("stage", { sha: d.main })}
                  >
                    Подготовить {d.main.slice(0, 8)}
                  </Button>
                )
              ) : (
                <Link className="font-bold text-brand" to={path}>
                  Загрузить проект →
                </Link>
              )}
            </div>
            <p className="text-sm mt-5 text-muted">
              {d.limit
                ? "За месяц использовано " +
                  (d.used / 60000).toFixed(3) +
                  " из 2 000 минут"
                : "Открытый проект · без лимита минут"}
            </p>
            {d.limit && (
              <progress
                className="w-full accent-brand"
                max={d.limit}
                value={d.used}
              />
            )}
          </Card>
          {d.staged && (
            <Card
              title="Предпросмотр"
              description="Эта сборка доступна только тебе. Публикация использует проверенные файлы и повторно не расходует минуты."
            >
              <p className="text-sm text-muted mb-3">
                {d.staged.sha.slice(0, 8)} · {d.staged.dir} · {d.staged.count}{" "}
                файлов · {d.staged.ms} мс
              </p>
              <a
                className="text-brand font-bold"
                target="_blank"
                rel="noreferrer"
                href={"/preview/" + id + "/" + d.staged.id + "/"}
              >
                Открыть сборку ↗
              </a>
              {d.staged.sha !== d.main && (
                <p className="mt-2 text-sm">
                  В main появились изменения. Перед публикацией подготовь новую
                  сборку.
                </p>
              )}
            </Card>
          )}
          {!!d.releases.length && (
            <Card title="История публикаций">
              {d.releases.map((r) => (
                <div
                  key={r.id}
                  className="py-3 border-b border-line flex flex-wrap gap-3 items-center"
                >
                  <div className="flex-1">
                    <b>{r.sha.slice(0, 8)}</b>
                    <p className="text-muted text-sm">
                      {new Date(r.stamp).toLocaleString("ru")} · {r.count}{" "}
                      файлов · {r.ms} мс
                    </p>
                  </div>
                  {d.live === r.id ? (
                    <span className="text-success">На сайте</span>
                  ) : (
                    <Button
                      variant="secondary"
                      onClick={() => act("rollback", { id: r.id })}
                    >
                      Вернуть
                    </Button>
                  )}
                </div>
              ))}
            </Card>
          )}
          <Card
            title="Свой домен"
            description="Для своей площадки сохрани домен и выгрузи активную версию с настройками Caddy. Для подключения нужны VPS и DNS."
          >
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                act("domain", {
                  domain: new FormData(e.currentTarget).get("domain"),
                });
              }}
            >
              <Field
                name="domain"
                defaultValue={d.domain}
                label="Домен"
                placeholder="example.com"
              />
              <Button variant="secondary">Сохранить адрес</Button>
            </form>
            {d.domain && (
              <p className="text-sm mt-2">{d.domain} · ожидает подключения</p>
            )}
            {d.domain && live && (
              <div className="mt-3">
                <Button
                  variant="secondary"
                  onClick={() =>
                    download(path + "/vps", "atlas-server.zip").catch((e) =>
                      set(String(e)),
                    )
                  }
                >
                  Скачать для VPS
                </Button>
                <p className="mt-3 text-sm text-muted">
                  Архив содержит сайт, compose.yaml и Caddyfile. На отдельном
                  сервере с Docker Compose направь DNS на IP сервера и запусти
                  docker compose up -d из папки архива. Порты 80 и 443 должны
                  быть свободны. Копия сайта обновляется отдельно.
                </p>
              </div>
            )}
          </Card>
        </fieldset>
      )}
    </ProjectFrame>
  );
}
