import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { unzipSync, zipSync } from "fflate";
import { cloud, account } from "./cloud";
import { Alert, Button, Card, Field } from "./ui";
export function base64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192)
    s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
async function read(list: FileList) {
  let total = 0;
  const files: Record<string, string> = Object.create(null);
  const check = (n: number) => {
    if ((total += n) > 11500000) throw Error("Снимок больше 11 МБ");
  };
  const skip = /(^|\/)(node_modules|\.git|\.DS_Store|__MACOSX)(\/|$)/;
  if (list.length === 1 && list[0]!.name.endsWith(".zip")) {
    if (list[0]!.size > 16000000) throw Error("Архив слишком большой");
    const archive = unzipSync(new Uint8Array(await list[0]!.arrayBuffer()), {
      filter: (f) => {
        if (skip.test(f.name) || f.name.endsWith("/")) return false;
        check(f.originalSize);
        return true;
      },
    });
    const paths = Object.keys(archive),
      first = paths[0]?.split("/")[0] + "/";
    const strip = paths.every((k) => k.startsWith(first));
    for (const k of paths)
      files[strip ? k.slice(first.length) : k] = base64(archive[k]!);
  } else
    for (const file of list) {
      const path =
        file.webkitRelativePath?.split("/").slice(1).join("/") || file.name;
      if (skip.test(path)) continue;
      check(file.size);
      files[path] = base64(new Uint8Array(await file.arrayBuffer()));
    }
  return files;
}
type History = {
  refs: Record<string, string>;
  log: {
    sha: string;
    branch: string;
    message: string;
    stamp: number;
    files: number;
  }[];
  prs: {
    id: string;
    branch: string;
    tip: string;
    closed?: boolean;
    merged: boolean;
  }[];
};
export async function download(url: string, name: string, git = false) {
  const res = await fetch("/workspace-api" + url, {
    headers: { "X-Atlas-User": account },
  });
  if (!res.ok) throw Error("Ошибка скачивания");
  const blob = git
    ? await res.blob()
    : new Blob([
        new Uint8Array(
          zipSync(
            Object.fromEntries(
              Object.entries((await res.json()) as Record<string, string>).map(
                ([p, v]) => [
                  p,
                  Uint8Array.from(atob(v), (c) => c.charCodeAt(0)),
                ],
              ),
            ),
          ),
        ),
      ]);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function Changes({ id, pr, tip }: { id: string; pr: string; tip: string }) {
  const { data } = useQuery<{ path: string; type: string }[]>({
    queryKey: ["projects", id, "diff", pr, tip],
    queryFn: () => cloud("/projects/" + id + "/diff?pr=" + pr),
  });
  return (
    <div className="text-sm text-muted mb-3">
      {data?.map((x) => (
        <p className="break-all" key={x.path}>
          {x.type} · {x.path}
        </p>
      ))}
    </div>
  );
}
export function HistoryPanel({ id }: { id: string }) {
  const url = "/projects/" + id,
    qc = useQueryClient();
  const { data: h, isError } = useQuery<History>({
    queryKey: ["projects", id, "history"],
    queryFn: () => cloud(url + "/history"),
  });
  const [branch, setBranch] = useState("main"),
    [files, setFiles] = useState<FileList>(),
    [busy, setBusy] = useState(false),
    [error, fail] = useState("");
  if (!h) return <p>{isError ? "История недоступна" : "Загружаем историю…"}</p>;
  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function send(action: string, data: object = {}) {
    await cloud(url + "/history", { action, branch, ...data });
    await qc.invalidateQueries({ queryKey: ["projects"] });
    qc.invalidateQueries({ queryKey: ["feed"] });
  }
  return (
    <div className="grid gap-5">
      {error && <Alert>{error}</Alert>}
      {h.refs.main && (
        <div className="flex gap-4 items-center flex-wrap">
          <Link to={url + "/map"} className="text-brand font-bold">
            Открыть карту →
          </Link>
          <button
            className="text-sm"
            onClick={() =>
              run(() => download(url + "/git-stream", "atlas.gitstream", true))
            }
          >
            Экспорт Git
          </button>
        </div>
      )}
      <Card
        title={h.refs.main ? "Сохранить изменения" : "Загрузка исходников"}
        description="Выбери ZIP или папку без секретов. Каждый коммит заменяет весь снимок ветки. До 2 500 файлов и 11 МБ."
      >
        <fieldset disabled={busy} className="grid gap-4">
          {h.refs.main && (
            <div className="flex flex-wrap gap-3">
              <select
                aria-label="Ветка"
                className="px-3 rounded-xl border border-line"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
              >
                {Object.keys(h.refs).map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
              <Button
                variant="secondary"
                onClick={() => {
                  const name = prompt("Имя новой ветки от main");
                  if (name)
                    run(async () => {
                      await send("branch", { branch: name });
                      setBranch(name);
                    });
                }}
              >
                Новая ветка
              </Button>
              {branch !== "main" && (
                <Button
                  variant="secondary"
                  onClick={() => run(() => send("pr"))}
                >
                  Предложить слияние
                </Button>
              )}
            </div>
          )}
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              const el = e.currentTarget,
                message = new FormData(el).get("message");
              if (files)
                run(async () => {
                  await send("commit", {
                    base: h.refs[branch] || null,
                    message,
                    files: await read(files),
                  });
                  el.reset();
                  setFiles(undefined);
                });
            }}
          >
            <div className="flex flex-wrap gap-2 items-center">
              {["ZIP", "Папка"].map((x) => (
                <label
                  key={x}
                  className="cursor-pointer rounded-xl px-4 py-3 text-sm font-bold text-brand bg-brand-wash"
                >
                  {x}
                  <input
                    className="sr-only"
                    type="file"
                    {...(x === "ZIP"
                      ? { accept: ".zip" }
                      : { webkitdirectory: "", multiple: true })}
                    onChange={(e) => setFiles(e.target.files || undefined)}
                  />
                </label>
              ))}
              <small>
                {files?.length === 1
                  ? files[0]?.name
                  : files?.length
                    ? files.length + " файлов"
                    : ""}
              </small>
            </div>
            <Field
              label="Описание изменений"
              name="message"
              required
              maxLength={250}
              defaultValue={h.refs.main ? "" : "Первый коммит"}
            />
            <Button disabled={!files?.length} loading={busy} type="submit">
              Сохранить в {branch}
            </Button>
          </form>
        </fieldset>
      </Card>
      {h.prs.map((pr) => (
        <Card key={pr.id} title={pr.branch + " → main · " + pr.tip.slice(0, 7)}>
          <Changes id={id} pr={pr.id} tip={pr.tip} />
          {pr.closed ? (
            "Закрыт без слияния"
          ) : pr.merged ? (
            "Объединено"
          ) : (
            <div className="flex flex-wrap gap-4">
              <Button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await send("merge", {
                      id: pr.id,
                      tip: pr.tip,
                      branch: "main",
                    });
                    setBranch("main");
                  })
                }
              >
                Объединить с main
              </Button>
              <Button
                disabled={busy}
                variant="secondary"
                onClick={() =>
                  run(() => send("close", { id: pr.id, tip: pr.tip }))
                }
              >
                Закрыть без слияния
              </Button>
            </div>
          )}
        </Card>
      ))}
      {!!h.log.length && (
        <Card title="История изменений">
          {h.log.map((c) => (
            <div
              key={c.sha}
              className="flex gap-3 items-center py-4 border-b border-line"
            >
              <div className="min-w-0 flex-1">
                <b className="break-words">{c.message}</b>
                <p className="text-xs text-muted mt-1">
                  {c.branch} · {c.sha.slice(0, 7)} ·{" "}
                  {new Date(c.stamp).toLocaleString("ru")} · файлов {c.files}
                </p>
              </div>
              <button
                className="font-bold text-brand"
                onClick={() =>
                  run(() =>
                    download(
                      url + "/download?sha=" + c.sha,
                      c.sha.slice(0, 7) + ".zip",
                    ),
                  )
                }
              >
                ZIP ↓
              </button>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
