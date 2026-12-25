import type { GithubStatusDto } from "@atlas/shared";
import { RiExternalLinkLine, RiFlaskLine, RiGithubFill } from "@remixicon/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, codeText, errorText } from "./api";
import { PageTitle, date } from "./pages";

import { useStepUp } from "./step-up";
import { Alert, Button, Card } from "./ui";

export const useGithubStatus = () => useQuery({ queryKey: ["github", "status"], queryFn: () => api<GithubStatusDto>("GET", "/github/status") });

/** Full-page navigation: the server redirects to GitHub and back. */
export const connectHref = (projectId?: string, popup = false) => {
  const q = new URLSearchParams({ ...(projectId ? { project: projectId } : {}), ...(popup ? { popup: "1" } : {}) }).toString();
  return `/api/github/connect${q ? `?${q}` : ""}`;
};

/** The server talks to a local stand-in: say so, so test data is never taken for a real repository. */
export function TestModeNotice({ status }: { status: GithubStatusDto | undefined }) {
  if (!status?.testMode) return null;
  return (
    <div role="status" className="flex gap-2.5 rounded-control border border-[#E0A100]/40 bg-[#FFF8E6] px-3.5 py-2.5 text-sm font-medium text-ink">
      <RiFlaskLine size={18} className="mt-0.5 shrink-0 text-[#B07D00]" aria-hidden />
      <span>Тестовый режим: вместо GitHub работает локальная заглушка. Репозитории в ней ненастоящие, это данные для проверки Atlas.</span>
    </div>
  );
}

/** Result of the GitHub round trip, passed back as ?connected=1 or ?error=CODE. */
export function GithubReturnNotice() {
  const [params] = useSearchParams();
  if (params.get("connected")) return <Alert tone="success">GitHub подключён.</Alert>;
  if (params.get("error")) return <Alert>{codeText(params.get("error"))}</Alert>;
  return null;
}

export function ConnectGithubCard({ status, projectId }: { status: GithubStatusDto | undefined; projectId?: string }) {
  
  if (!status) return null;
  if (!status.configured) {
    if(import.meta.env.VITE_LOCAL) return <Card title="GitHub">Для импорта репозиториев потребуется сервер Atlas. В предпросмотре можно изучить код и карту проекта Atlas.</Card>;
    return (
      <Card title="Интеграция с GitHub не настроена" description="На этом сервере Atlas ещё нет данных приложения GitHub.">
        <p className="text-[15px] text-muted">
          Владелец сервера создаёт приложение GitHub по инструкции <code className="rounded bg-brand-wash px-1">README.md</code> и задаёт его данные в настройках сервера. После
          этого здесь появится кнопка подключения.
        </p>
      </Card>
    );
  }
  const reauth = status.account?.status === "reauth";
  return (
    <Card
      title={reauth ? "Подключите GitHub заново" : "Подключите GitHub"}
      description="Интеграция для импорта существующих репозиториев. Atlas читает только те, которые вы сами выберете на GitHub."
    >
      <ul className="mb-5 space-y-1.5 text-[15px] text-muted">
        <li>• Права приложения: чтение содержимого и метаданных. Изменять код Atlas не может.</li>
        <li>• Код остаётся на GitHub. AtlasHub сохраняет структуру папок, названия и размеры файлов, без содержимого.</li>
        <li>• Отключить доступ можно в любой момент здесь или в настройках GitHub.</li>
      </ul>
      <a
        href={connectHref(projectId)}
        className="inline-flex h-11 items-center gap-2 rounded-control bg-ink px-5 text-[15px] font-semibold text-white hover:bg-ink/90">
        <RiGithubFill size={20} aria-hidden />
        {reauth ? "Подключить GitHub заново" : "Подключить GitHub"}
      </a>
    </Card>
  );
}

/** Settings → Integrations. GitHub is an external integration; AtlasHub is Atlas's own section. */
export function IntegrationsPage() {
  const qc = useQueryClient();
  const status = useGithubStatus();
  const [confirm, setConfirm] = useState(false);
  const stepUp = useStepUp();
  const disconnect = useMutation({
    mutationFn: () => stepUp.run(() => api<{ revokedAtGithub: boolean }>("DELETE", "/github")),
    onSuccess: () => {
      setConfirm(false);
      qc.invalidateQueries({ queryKey: ["github"] });
    },
  });
  const s = status.data;
  const account = s?.account;

  return (
    <>
      <Link to="/settings" className="text-sm font-semibold text-muted hover:text-brand">
        ← Настройки
      </Link>
      <div className="mt-2">
        <PageTitle title="Интеграции" subtitle="Внешние сервисы, из которых Atlas импортирует проекты." />
      </div>
      <div className="space-y-5">
        {stepUp.dialog}
        <TestModeNotice status={s} />
        <GithubReturnNotice />
        {status.isError && <Alert>{errorText(status.error)}</Alert>}
        {disconnect.isSuccess && (
          <Alert tone="success">
            GitHub отключён.{" "}
            {disconnect.data.revokedAtGithub ? "Доступ Atlas отозван и на стороне GitHub." : "GitHub не ответил: отзовите доступ в настройках GitHub вручную."}
          </Alert>
        )}
        {account && account.status === "active" ? (
          <Card
            title="GitHub"
            description="Импорт существующих репозиториев."
            action={<span className="rounded-full bg-success-wash px-2.5 py-1 text-xs font-semibold text-success">подключено</span>}
          >
            <div className="flex flex-wrap items-center gap-4">
              {account.avatarUrl ? (
                <img src={account.avatarUrl} alt="" width={48} height={48} className="rounded-full" />
              ) : (
                <RiGithubFill size={48} aria-hidden />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-lg font-bold">@{account.login}</p>
                <p className="text-sm text-muted">Подключён {date(account.connectedAt)}</p>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap gap-3">
              {s?.installUrl && (
                <a href={s.installUrl} target="_blank" rel="noreferrer" className="inline-flex h-11 items-center gap-2 rounded-control border border-line px-5 text-[15px] font-semibold hover:border-brand-soft hover:bg-brand-wash">
                  Выбрать репозитории на GitHub
                  <RiExternalLinkLine size={16} aria-hidden />
                </a>
              )}
              {!confirm && (
                <Button variant="danger" onClick={() => setConfirm(true)}>
                  Отключить GitHub
                </Button>
              )}
            </div>
            {confirm && (
              <div className="mt-5 rounded-control border border-danger/25 bg-danger-wash p-4">
                <p className="text-[15px]">
                  Atlas отзовёт свой доступ к GitHub. Импортированная структура проектов в AtlasHub останется, но обновлять её будет нельзя, пока вы не подключите GitHub снова.
                  Приложение Atlas останется установленным на GitHub: удалить его можно в настройках GitHub.
                </p>
                <div className="mt-3 flex gap-3">
                  <Button variant="danger" loading={disconnect.isPending} onClick={() => disconnect.mutate()}>
                    Да, отключить
                  </Button>
                  <Button variant="secondary" onClick={() => setConfirm(false)}>
                    Отмена
                  </Button>
                </div>
                {disconnect.isError && <div className="mt-3"><Alert>{errorText(disconnect.error)}</Alert></div>}
              </div>
            )}
          </Card>
        ) : (
          <ConnectGithubCard status={s} />
        )}
      </div>
    </>
  );
}
