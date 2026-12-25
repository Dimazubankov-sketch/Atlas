import type { TaskDetailDto, TaskDiffDto, TaskGitDto } from "@atlas/shared";
import { RiArrowDownSLine, RiArrowRightSLine, RiCheckLine, RiCloseLine, RiExternalLinkLine, RiGitBranchLine, RiGitPullRequestLine, RiTimeLine } from "@remixicon/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api, errorText } from "../api";
import { Markdown } from "../code/markdown";
import { useStepUp } from "../step-up";
import { Alert, Button, cx } from "../ui";

// The work on a task (stage 7): the agent's report, the checks, what changed on the task branch, and the pull
// request — opened only by the owner, after the password. Atlas never merges and never releases.

const short = (sha: string | null) => (sha ? sha.slice(0, 7) : "—");

function Diff({ diff }: { diff: TaskDiffDto }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(diff.files.slice(0, 3).map((f) => f.path)));
  if (!diff.files.length) return <p className="text-sm text-muted">Изменений в ветке пока нет.</p>;
  return (
    <ul className="space-y-2" data-testid="task-diff">
      {diff.files.map((f) => {
        const shown = open.has(f.path);
        return (
          <li key={f.path} className="overflow-hidden rounded-lg border border-line">
            <button
              type="button"
              onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(f.path)) n.delete(f.path); else n.add(f.path); return n; })}
              aria-expanded={shown}
              className="flex min-h-10 w-full items-center gap-2 bg-[#fbfaff] px-3 py-1.5 text-left text-sm hover:bg-brand-wash"
            >
              {shown ? <RiArrowDownSLine size={16} aria-hidden /> : <RiArrowRightSLine size={16} aria-hidden />}
              <span className={cx("shrink-0 rounded px-1.5 text-xs font-semibold", f.status === "added" ? "bg-emerald-50 text-emerald-800" : f.status === "deleted" ? "bg-rose-50 text-rose-800" : "bg-brand-wash text-ink")}>
                {f.status === "added" ? "новый" : f.status === "deleted" ? "удалён" : "изменён"}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-[13px]">{f.path}</span>
              <span className="shrink-0 text-xs font-semibold text-emerald-700">+{f.additions}</span>
              <span className="shrink-0 text-xs font-semibold text-rose-700">−{f.deletions}</span>
            </button>
            {shown &&
              (f.hunks ? (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse font-mono text-[12.5px] leading-[1.5]">
                    <tbody>
                      {f.hunks.map((h, i) => {
                        let o = h.oldStart, n = h.newStart;
                        return [
                          <tr key={`h${i}`} className="bg-brand-wash/60 text-muted">
                            <td colSpan={3} className="px-3 py-0.5">
                              @@ −{h.oldStart},{h.oldLines} +{h.newStart},{h.newLines} @@
                            </td>
                          </tr>,
                          ...h.lines.map(([op, text], j) => {
                            const row = (
                              <tr key={`${i}-${j}`} className={op === "+" ? "bg-emerald-50" : op === "-" ? "bg-rose-50" : undefined} data-op={op}>
                                <td className="w-px select-none whitespace-nowrap px-2 text-right text-faint">{op !== "+" ? o : ""}</td>
                                <td className="w-px select-none whitespace-nowrap border-r border-line px-2 text-right text-faint">{op !== "-" ? n : ""}</td>
                                <td className="whitespace-pre px-3">
                                  <span className="select-none text-faint">{op === " " ? " " : op}</span>
                                  {text || " "}
                                </td>
                              </tr>
                            );
                            if (op !== "+") o++;
                            if (op !== "-") n++;
                            return row;
                          }),
                        ];
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="px-3 py-2 text-sm text-muted">{f.note === "binary" ? "Не текстовый файл." : "Изменение слишком большое, чтобы показать его здесь. Посмотрите его на GitHub."}</p>
              ))}
          </li>
        );
      })}
    </ul>
  );
}

function PullRequest({ d, git, onChange }: { d: TaskDetailDto; git: TaskGitDto | undefined; onChange: (r: TaskDetailDto) => void }) {
  const t = d.task;
  const stepUp = useStepUp();
  const [sure, setSure] = useState(false);
  const open = useMutation({ mutationFn: () => stepUp.run(() => api<TaskDetailDto>("POST", `/tasks/${t.id}/pull-request`)), onSuccess: (r) => { setSure(false); onChange(r); } });
  const pr = git?.pr ?? (t.git.pr ? { ...t.git.pr, state: "open" as const, merged: false, mergeable: null } : null);
  if (pr)
    return (
      <div className="rounded-control border border-line px-4 py-3" data-testid="task-pr">
        <a href={pr.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 font-semibold text-brand hover:underline">
          <RiGitPullRequestLine size={18} aria-hidden />
          Pull Request #{pr.number}
          <RiExternalLinkLine size={14} aria-hidden />
        </a>
        <p className="mt-0.5 text-sm text-muted">
          {pr.merged ? "Слит." : pr.state === "closed" ? "Закрыт без слияния." : pr.mergeable === false ? "Открыт. GitHub видит конфликт с основной веткой." : "Открыт и ждёт рассмотрения."} Слияние и выпуск — только вами на GitHub; Atlas их не выполняет.
        </p>
      </div>
    );
  const can = (t.status === "review" || t.status === "done") && t.git.headCommit && t.git.headCommit !== t.git.baseCommit;
  if (!can) return null;
  return (
    <div className="rounded-control border border-line px-4 py-3">
      {sure ? (
        <>
          <p className="text-[15px] font-semibold">Отправить изменения на рассмотрение?</p>
          <p className="mt-1 text-sm text-muted">
            Atlas откроет Pull Request из ветки <span className="font-mono">{t.git.branch}</span> в <span className="font-mono">{t.git.baseBranch}</span> от вашего имени. Основная ветка не изменится: слить изменения сможете только вы на GitHub.
          </p>
          {git?.foreign && <div className="mt-2"><Alert>В ветке задачи есть коммиты, сделанные не через Atlas. Pull Request не будет создан, пока это не прояснится.</Alert></div>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" loading={open.isPending} onClick={() => open.mutate()} data-testid="task-pr-confirm">
              Создать Pull Request
            </Button>
            <Button type="button" variant="secondary" onClick={() => setSure(false)}>
              Отмена
            </Button>
          </div>
        </>
      ) : (
        <Button type="button" onClick={() => setSure(true)} data-testid="task-pr-open">
          <RiGitPullRequestLine size={18} aria-hidden />
          Отправить на рассмотрение (Pull Request)
        </Button>
      )}
      {open.isError && <div className="mt-2"><Alert>{errorText(open.error)}</Alert></div>}
      {stepUp.dialog}
    </div>
  );
}

export function TaskWork({ d, onChange }: { d: TaskDetailDto; onChange: (r: TaskDetailDto) => void }) {
  const t = d.task;
  const started = !!t.git.branch;
  const changed = started && t.git.headCommit !== t.git.baseCommit;
  const git = useQuery({ queryKey: ["tasks", "one", t.id, "git", t.git.headCommit, t.git.pr?.number], enabled: started, queryFn: () => api<TaskGitDto>("GET", `/tasks/${t.id}/git`), retry: false });
  const diff = useQuery({ queryKey: ["tasks", "one", t.id, "diff", t.git.headCommit], enabled: changed, queryFn: () => api<TaskDiffDto>("GET", `/tasks/${t.id}/diff`), retry: false, staleTime: 5 * 60_000 });
  const report = [...d.events].reverse().find((e) => e.type === "report");
  if (!started && !report) return null;
  const tests = (report?.data.tests as { command: string; passed: boolean; output?: string }[] | undefined) ?? [];
  return (
    <div data-testid="task-work">
      {report && (
        <section className="mt-6">
          <h2 className="mb-2 text-[15px] font-bold">Отчёт агента</h2>
          <div className="rounded-control bg-brand-wash/60 px-4 py-3" data-testid="task-report">
            <Markdown text={String(report.data.summary ?? "")} />
            {tests.length > 0 && (
              <ul className="mt-3 space-y-1">
                {tests.map((x, i) => (
                  <li key={i} className="text-sm">
                    <span className={cx("inline-flex items-center gap-1 font-semibold", x.passed ? "text-emerald-700" : "text-danger")}>
                      {x.passed ? <RiCheckLine size={16} aria-hidden /> : <RiCloseLine size={16} aria-hidden />}
                      <span className="font-mono text-[13px]">{x.command}</span>
                    </span>
                    {x.output && <pre className="mt-0.5 overflow-x-auto whitespace-pre-wrap rounded bg-white px-2 py-1 font-mono text-xs text-muted">{x.output}</pre>}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-xs text-muted">Тесты запускал агент в своей среде; Atlas показывает их по его отчёту. Проверки GitHub — ниже.</p>
          </div>
        </section>
      )}
      {started && (
        <section className="mt-6" data-testid="task-git">
          <h2 className="mb-2 text-[15px] font-bold">Изменения</h2>
          <p className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            <span className="inline-flex items-center gap-1 font-mono text-[13px] text-ink">
              <RiGitBranchLine size={15} aria-hidden />
              {t.git.branch}
            </span>
            <span>
              от {t.git.baseBranch} {short(t.git.baseCommit)} · сейчас {short(t.git.headCommit)}
            </span>
          </p>
          {git.data?.foreign && <div className="mb-2"><Alert>В ветке задачи появились коммиты не из Atlas. Изменения агента и Pull Request приостановлены.</Alert></div>}
          {git.data?.baseMoved && <p className="mb-2 rounded-control bg-amber-50 px-3 py-2 text-sm text-amber-900">Основная ветка изменилась с начала задачи. Если изменения пересекаются, GitHub покажет конфликт в Pull Request.</p>}
          {git.isError && <div className="mb-2"><Alert>{errorText(git.error)}</Alert></div>}
          {git.data && git.data.checks.length > 0 && (
            <ul className="mb-3 flex flex-wrap gap-2" data-testid="task-checks">
              {git.data.checks.map((c, i) => (
                <li key={i} className={cx("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold", c.conclusion === "success" ? "bg-emerald-50 text-emerald-800" : c.conclusion ? "bg-rose-50 text-rose-800" : "bg-brand-wash text-muted")}>
                  {c.conclusion === "success" ? <RiCheckLine size={14} aria-hidden /> : c.conclusion ? <RiCloseLine size={14} aria-hidden /> : <RiTimeLine size={14} aria-hidden />}
                  {c.name}
                </li>
              ))}
            </ul>
          )}
          {diff.isError && <Alert>{errorText(diff.error)}</Alert>}
          {changed ? diff.data ? <Diff diff={diff.data} /> : !diff.isError && <p className="text-sm text-muted">Загрузка изменений…</p> : <p className="text-sm text-muted">Ветка создана, изменений пока нет.</p>}
          <div className="mt-4">
            <PullRequest d={d} git={git.data} onChange={onChange} />
          </div>
        </section>
      )}
    </div>
  );
}
