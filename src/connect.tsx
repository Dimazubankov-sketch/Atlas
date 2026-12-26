import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { cloud, account } from "./cloud";
import { Button, Card, Alert } from "./ui";
import { Link } from "react-router-dom";
import { zipSync, strToU8 } from "fflate";
export function Connect() {
  const [studio, grant] = useState(false);
  const [deploy, allowDeploy] = useState(false);
  const [write, permit] = useState(false);
  const [id, select] = useState(""),
    [token, show] = useState(""),
    [err, fail] = useState(""),
    [hits, set] = useState<
      { path: string; line: number; fragment: string }[] | null
    >(null);
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: async () => (await cloud("/projects")).projects,
    enabled: !!account,
  });
  const keys = useQuery({
    queryKey: ["keys"],
    queryFn: () => cloud("/keys"),
    enabled: !!account,
  });
  const ready = projects.data || [];
  const project = id || ready[0]?.id;
  if (!account)
    return (
      <Link className="font-bold text-brand" to="/access">
        Войти для подключения ИИ →
      </Link>
    );
  if (!project)
    return (
      <Link className="font-bold text-brand" to="/projects">
        Создай проект или карту →
      </Link>
    );
  async function run(f: () => Promise<void>) {
    try {
      fail("");
      await f();
    } catch (e) {
      fail(String(e));
    }
  }
  return (
    <div className="grid gap-4">
      <h1 className="font-bold text-2xl">ИИ-агенты</h1>
      <select
        className="border border-line rounded-xl p-3"
        aria-label="Проект"
        value={project}
        onChange={(e) => {
          select(e.target.value);
          permit(false);
          grant(false);
          allowDeploy(false);
          show("");
          set(null);
        }}
      >
        {ready.map((p: any) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      {err && <Alert>{err}</Alert>}
      {ready.find((p: any) => p.id === project)?.source && (
        <>
          {" "}
          <Card
            title="Проверить поиск"
            description="Ищи по файлу или функции. Для агента есть task_context с выбором папки и лимитом от 512 до 8 000 символов."
          >
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const scope = String(
                  new FormData(e.currentTarget).get("scope") || "",
                ).trim();
                const q = String(new FormData(e.currentTarget).get("term"));
                run(async () => {
                  const found = await cloud(
                    "/projects/" +
                      project +
                      "/search?q=" +
                      encodeURIComponent(q) +
                      "&path=" +
                      encodeURIComponent(scope),
                  );
                  set(found);
                });
              }}
            >
              <input
                className="w-full border border-line rounded-xl p-3"
                name="scope"
                placeholder="Папка, например apps/chat (необязательно)"
                aria-label="Область поиска"
              />
              <input
                className="min-w-0 flex-1 border border-line px-3 rounded-xl"
                name="term"
                required
                placeholder="chat, sendMessage…"
              />
              <Button>Найти</Button>
            </form>
            {hits?.length === 0 && (
              <p className="mt-3 text-muted">Совпадений нет</p>
            )}
            {hits?.map((x) => (
              <details key={x.path} className="mt-3 text-sm">
                <summary className="cursor-pointer break-all font-bold">
                  {x.path} · {x.line}
                </summary>
                <pre className="mt-2 bg-brand-wash whitespace-pre-wrap break-all rounded-xl p-3">
                  {x.fragment}
                </pre>
              </details>
            ))}
          </Card>
          <Card
            title="Локальный MCP"
            description="Снимок main и сервер для локального агента. Архив содержит исходники. После изменений скачай новый снимок."
          >
            <Button
              onClick={() =>
                run(async () => {
                  const s = await cloud("/projects/" + project + "/context");
                  const code = await (await fetch("/atlas-mcp.mjs")).text();
                  const bytes = zipSync({
                    "atlas-mcp.mjs": strToU8(code),
                    "context.json": strToU8(JSON.stringify(s)),
                  });
                  const a = document.createElement("a");
                  a.href = URL.createObjectURL(
                    new Blob([new Uint8Array(bytes)]),
                  );
                  a.download = "atlas-mcp.zip";
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
                })
              }
            >
              Скачать MCP для Node.js
            </Button>
            <p className="text-sm mt-3">
              Распакуй архив. В клиенте MCP выбери stdio, команду node и два
              аргумента с полными путями к atlas-mcp.mjs и context.json. Нужен
              Node.js 20+.
            </p>
          </Card>
        </>
      )}
      <Card
        title="Удалённый MCP"
        description="По умолчанию доступно только чтение main. Для HTTP-клиента нужен доступ к самому тестовому сайту."
      >
        <code className="break-all text-sm">
          {location.origin}/workspace-api/mcp
        </code>
        <label className="flex items-center gap-3 my-3 text-sm">
          <input
            type="checkbox"
            checked={studio}
            onChange={(e) => grant(e.target.checked)}
          />
          Разрешить чтение и изменение личных записей, связей, анимации и камеры
          (read_studio, save_studio)
        </label>
        <label className="flex items-center gap-3 my-3 text-sm">
          <input
            type="checkbox"
            checked={write}
            onChange={(e) => permit(e.target.checked)}
          />
          Разрешить создание ветки, коммита и запроса на слияние. Без изменения
          main.
        </label>
        <label className="flex items-center gap-3 my-3 text-sm">
          <input
            type="checkbox"
            checked={deploy}
            onChange={(e) => allowDeploy(e.target.checked)}
          />
          Разрешить агенту готовить и публиковать main на тестовом сайте без
          дополнительного подтверждения.
        </label>
        <div className="my-3">
          <Button
            disabled={
              !studio && !ready.find((p: any) => p.id === project)?.source
            }
            onClick={() =>
              run(async () => {
                show(
                  (await cloud("/keys", { project, write, deploy, studio }))
                    .token,
                );
                keys.refetch();
              })
            }
          >
            Создать ключ
          </Button>
        </div>
        {token && (
          <p className="break-all p-3 bg-brand-wash rounded-xl">
            Скопируй сейчас. Заголовок Authorization: Bearer {token}
          </p>
        )}
        {keys.data
          ?.filter((k: any) => k.project === project)
          .map((k: any) => (
            <p className="mt-3" key={k.id}>
              {k.studio && "Блокнот и сцены · "}
              {k.deploy && "Деплой · "}
              {k.write ? "Правки в ветке" : "Чтение"} ·{" "}
              {new Date(k.created).toLocaleString("ru")}{" "}
              <button
                className="text-danger"
                onClick={() =>
                  run(async () => {
                    await cloud("/keys", { id: k.id }, "DELETE");
                    show("");
                    keys.refetch();
                  })
                }
              >
                Отозвать
              </button>
            </p>
          ))}
      </Card>
    </div>
  );
}
