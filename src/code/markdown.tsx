import { Fragment, type ReactNode } from "react";
import { TOKEN_CLASS, highlight, langOfFence } from "./highlight";

/**
 * A small Markdown reader for the repository's documents (stage 5): headings, paragraphs, lists, quotes, code blocks,
 * tables, inline code, emphasis and links. Everything becomes React elements: no HTML from the document is ever put
 * into the page, so a document cannot run anything. Links: web addresses open outside; a path inside the repository
 * goes through `onPath` (the code view of that file), anything else stays text.
 */
export interface MarkdownProps {
  text: string;
  /** A relative link of the document resolved to a repository path, or null when it leads outside. */
  resolve?: (href: string) => string | null;
  onPath?: (path: string, anchor: string | null) => void;
  /** A path written as code (`apps/web/src/x.ts`) that is a file of the repository: shown as a link to it. */
  isPath?: (text: string) => boolean;
}

type Block =
  | { k: "h"; level: number; text: string; line: number }
  | { k: "p"; text: string }
  | { k: "code"; lang: string; text: string }
  | { k: "list"; ordered: boolean; items: string[] }
  | { k: "quote"; text: string }
  | { k: "table"; head: string[]; rows: string[][] }
  | { k: "hr" };

export function parseBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: Block[] = [];
  let i = 0;
  const isTableSep = (l: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
  const cells = (l: string) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
  while (i < lines.length) {
    const l = lines[i]!;
    const fence = /^\s*(```|~~~)\s*([\w+-]*)/.exec(l);
    if (fence) {
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i]!.trimStart().startsWith(fence[1]!); i++) body.push(lines[i]!);
      out.push({ k: "code", lang: fence[2] ?? "", text: body.join("\n") });
      i++;
      continue;
    }
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(l);
    if (h) {
      out.push({ k: "h", level: h[1]!.length, text: h[2]!, line: i + 1 });
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) {
      out.push({ k: "hr" });
      i++;
      continue;
    }
    if (l.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1]!)) {
      const head = cells(l);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i]!.includes("|") && lines[i]!.trim(); i++) rows.push(cells(lines[i]!));
      out.push({ k: "table", head, rows });
      continue;
    }
    if (/^\s*>/.test(l)) {
      const body: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]!); i++) body.push(lines[i]!.replace(/^\s*>\s?/, ""));
      out.push({ k: "quote", text: body.join(" ") });
      continue;
    }
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(l);
    if (item) {
      const ordered = /\d/.test(item[2]!);
      const items: string[] = [];
      for (; i < lines.length; i++) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]!);
        if (m) items.push((m[1]!.length >= 2 ? "  " : "") + m[3]!);
        else if (lines[i]!.trim() && /^\s{2,}/.test(lines[i]!) && items.length) items[items.length - 1] += " " + lines[i]!.trim();
        else break;
      }
      out.push({ k: "list", ordered, items });
      continue;
    }
    if (!l.trim()) {
      i++;
      continue;
    }
    const body: string[] = [];
    for (; i < lines.length && lines[i]!.trim() && !/^(#{1,6}\s|\s*(```|~~~)|\s*>|\s*([-*+]|\d+[.)])\s)/.test(lines[i]!); i++) body.push(lines[i]!.trim());
    if (!body.length) body.push(lines[i++]!.trim());
    out.push({ k: "p", text: body.join(" ") });
  }
  return out;
}

const slug = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s+/g, "-");

function Inline({ text, p }: { text: string; p: MarkdownProps }) {
  const out: ReactNode[] = [];
  // `code`, [text](href), **strong**, *em* / _em_, in that order of precedence.
  const re = /`([^`]+)`|\[([^\]]+)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)|\*\*([^*]+)\*\*|(?<![\w*])\*([^*\s][^*]*)\*(?!\w)|(?<![\w_])_([^_\s][^_]*)_(?!\w)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) {
      const code = <code className="rounded bg-brand-wash px-1 py-[1px] font-mono text-[0.9em]">{m[1]}</code>;
      const path = m[1].replace(/\/$/, "");
      out.push(
        p.isPath?.(path) && p.onPath ? (
          <button key={n++} type="button" onClick={() => p.onPath!(path, null)} className="text-brand underline decoration-brand/30 underline-offset-2 hover:decoration-brand" data-testid="markdown-path">
            {code}
          </button>
        ) : (
          <span key={n++}>{code}</span>
        ),
      );
    }
    else if (m[2] !== undefined) {
      const href = m[3]!;
      const label = <Inline text={m[2]} p={p} />;
      if (/^https?:\/\//i.test(href)) out.push(<a key={n++} href={href} target="_blank" rel="noreferrer noopener" className="font-medium text-brand hover:underline">{label}</a>);
      else if (href.startsWith("#")) out.push(<a key={n++} href={`#${slug(decodeURIComponent(href.slice(1)))}`} className="font-medium text-brand hover:underline">{label}</a>);
      else {
        const [path, anchor] = href.split("#") as [string, string | undefined];
        const target = p.resolve?.(path) ?? null;
        out.push(
          target && p.onPath ? (
            <button key={n++} type="button" onClick={() => p.onPath!(target, anchor ?? null)} className="font-medium text-brand hover:underline">
              {label}
            </button>
          ) : (
            <span key={n++}>{label}</span>
          ),
        );
      }
    } else if (m[4] !== undefined) out.push(<strong key={n++}>{m[4]}</strong>);
    else out.push(<em key={n++}>{m[5] ?? m[6]}</em>);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const lines = text.split("\n");
  const tokens = highlight(lines, langOfFence(lang));
  return (
    <pre className="overflow-x-auto rounded-lg border border-line bg-[#fbfaff] p-3 font-mono text-[13px] leading-snug text-ink" data-lang={lang || undefined}>
      {tokens
        ? lines.map((l, n) => (
            <Fragment key={n}>
              {tokens[n]!.map(([k, t], j) => (k ? <span key={j} className={TOKEN_CLASS[k]}>{t}</span> : <Fragment key={j}>{t}</Fragment>))}
              {n < lines.length - 1 && "\n"}
            </Fragment>
          ))
        : text}
    </pre>
  );
}

const H = ["text-2xl", "text-xl", "text-lg", "text-base", "text-[15px]", "text-sm"];

export function Markdown(p: MarkdownProps) {
  const blocks = parseBlocks(p.text);
  return (
    <div className="space-y-3 text-[15px] leading-relaxed text-ink" data-testid="markdown">
      {blocks.map((b, i) => {
        switch (b.k) {
          case "h": {
            const Tag = `h${Math.min(6, b.level + 1)}` as "h2";
            return (
              <Tag key={i} id={slug(b.text)} data-line={b.line} className={`${H[b.level - 1]} scroll-mt-20 pt-2 font-bold`}>
                <Inline text={b.text} p={p} />
              </Tag>
            );
          }
          case "p":
            return <p key={i}><Inline text={b.text} p={p} /></p>;
          case "code":
            return <CodeBlock key={i} lang={b.lang} text={b.text} />;
          case "quote":
            return <blockquote key={i} className="border-l-4 border-brand-soft pl-3 text-muted"><Inline text={b.text} p={p} /></blockquote>;
          case "hr":
            return <hr key={i} className="border-line" />;
          case "list": {
            const Tag = b.ordered ? "ol" : "ul";
            return (
              <Tag key={i} className={`${b.ordered ? "list-decimal" : "list-disc"} space-y-1 pl-6`}>
                {b.items.map((t, j) => (
                  <li key={j} className={t.startsWith("  ") ? "ml-5" : undefined}><Inline text={t.trim()} p={p} /></li>
                ))}
              </Tag>
            );
          }
          case "table":
            return (
              <div key={i} className="overflow-x-auto">
                <table className="min-w-full border-collapse text-sm">
                  <thead>
                    <tr>{b.head.map((c, j) => <th key={j} className="border-b border-line px-2 py-1.5 text-left font-semibold"><Inline text={c} p={p} /></th>)}</tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r, j) => (
                      <tr key={j} className="border-b border-line/60">{r.map((c, k) => <td key={k} className="px-2 py-1.5 align-top"><Inline text={c} p={p} /></td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          default:
            return <Fragment key={i} />;
        }
      })}
    </div>
  );
}
