// Syntax highlighting for the code view (stage 5), without a dependency: a small tokenizer per family of languages.
// It colours what reading needs (comments, strings, keywords, numbers, types, tags) and never changes the text: the
// tokens of a line always join back into exactly that line. State that spans lines (block comments, multi-line
// strings) is carried from line to line. Unknown languages and very large files stay plain.

export type Tok = "c" | "s" | "k" | "n" | "t" | "f" | "p" | "a" | "m";
/** A token: its kind (null for plain text) and its text. */
export type Token = [Tok | null, string];

interface Lang {
  /** Line comment starters. */
  line: string[];
  /** Block comment [open, close]. */
  block?: [string, string];
  /** String quotes; a quote listed in `multi` may span lines. */
  quotes: string;
  multi?: string;
  /** Python-style triple quotes. */
  triple?: boolean;
  keywords: Set<string>;
  /** Literals coloured like keywords. */
  consts?: Set<string>;
  /** Words starting with a capital letter are types. */
  types?: boolean;
  /** `@decorator`, `$var`, `#directive`. */
  marks?: RegExp;
}

const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean));
const CONSTS = words("true false null undefined NaN Infinity None True False nil");

const JS = words(
  "abstract any as async await boolean break case catch class const constructor continue debugger declare default delete do else enum export extends finally for from function get if implements import in infer instanceof interface is keyof let module namespace never new number object of package private protected public readonly return satisfies set static string super switch symbol this throw try type typeof unique unknown var void while with yield",
);
const C_LIKE = words(
  "abstract break case catch char class const continue default do double else enum extends final finally float for func go goto if implements import int interface long new package private protected public return short static struct super switch this throw throws try var void volatile while defer chan map range select type fn let mut impl trait pub use mod crate self match loop where unsafe async await move ref dyn val fun when object companion override open data sealed lateinit internal namespace using virtual sizeof typedef union unsigned signed extern auto register inline template typename delete operator friend",
);
const PY = words("and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case self");
const SH = words("if then else elif fi for while until do done case esac in function return local export readonly set unset shift exit source alias echo cd test trap eval exec");
const SQL = words(
  "select from where insert into values update set delete create table alter drop add column index unique primary key foreign references on join left right inner outer full cross group by order having limit offset as and or not null is in exists between like default constraint check cascade returning with union all distinct case when then else end begin commit rollback transaction if do language function returns trigger for each row execute procedure grant revoke to schema extension type enum text integer bigint smallint serial bigserial boolean timestamp timestamptz date time uuid jsonb json varchar char numeric real double precision bytea",
);
const RB = words("alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require attr_accessor attr_reader private protected public");
const PHP = words("abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile extends final finally fn for foreach function global goto if implements include instanceof insteadof interface isset list match namespace new or print private protected public readonly require return static switch throw trait try unset use var while yield");

const LANGS: Record<string, Lang> = {
  js: { line: ["//"], block: ["/*", "*/"], quotes: "'\"`", multi: "`", keywords: JS, consts: CONSTS, types: true, marks: /^@[\w.]+/ },
  c: { line: ["//"], block: ["/*", "*/"], quotes: "'\"`", multi: "`", keywords: C_LIKE, consts: CONSTS, types: true, marks: /^(?:@[\w.]+|#\s*\w+)/ },
  json: { line: [], quotes: '"', keywords: new Set(), consts: CONSTS },
  css: { line: [], block: ["/*", "*/"], quotes: "'\"", keywords: words("important media import from to supports keyframes font-face layer apply tailwind theme"), marks: /^(?:@[\w-]+|--[\w-]+|#[0-9a-fA-F]{3,8}\b)/ },
  py: { line: ["#"], quotes: "'\"", triple: true, keywords: PY, consts: CONSTS, types: true, marks: /^@[\w.]+/ },
  sh: { line: ["#"], quotes: "'\"", keywords: SH, marks: /^\$(?:\{[^}]*\}|\w+|[@#?$!*0-9])/ },
  yaml: { line: ["#"], quotes: "'\"", keywords: new Set(), consts: words("true false null yes no on off ~") },
  toml: { line: ["#"], quotes: "'\"", keywords: new Set(), consts: words("true false") },
  sql: { line: ["--"], block: ["/*", "*/"], quotes: "'\"", keywords: SQL, consts: words("true false null") },
  rb: { line: ["#"], quotes: "'\"", keywords: RB, consts: CONSTS, types: true, marks: /^(?::\w+|@{1,2}\w+)/ },
  php: { line: ["//", "#"], block: ["/*", "*/"], quotes: "'\"", keywords: PHP, consts: CONSTS, types: true, marks: /^\$\w+/ },
  docker: { line: ["#"], quotes: "'\"", keywords: words("FROM AS RUN CMD LABEL EXPOSE ENV ADD COPY ENTRYPOINT VOLUME USER WORKDIR ARG ONBUILD STOPSIGNAL HEALTHCHECK SHELL"), marks: /^\$(?:\{[^}]*\}|\w+)/ },
};

const BY_EXT: Record<string, string> = {
  ts: "js", tsx: "js", js: "js", jsx: "js", mjs: "js", cjs: "js", mts: "js", cts: "js", vue: "js", svelte: "js",
  java: "c", kt: "c", kts: "c", go: "c", rs: "c", c: "c", h: "c", cc: "c", cpp: "c", hpp: "c", cs: "c", swift: "c", scala: "c", dart: "c", gradle: "c",
  json: "json", jsonc: "js", json5: "js", webmanifest: "json",
  css: "css", scss: "css", sass: "css", less: "css",
  py: "py", pyi: "py",
  sh: "sh", bash: "sh", zsh: "sh", env: "sh",
  yml: "yaml", yaml: "yaml", toml: "toml", ini: "toml", conf: "sh",
  sql: "sql", rb: "rb", rake: "rb", gemspec: "rb", php: "php",
  html: "html", htm: "html", xml: "html", svg: "html", md: "md", mdx: "md", markdown: "md",
};
const BY_NAME: Record<string, string> = { dockerfile: "docker", makefile: "sh", gemfile: "rb", rakefile: "rb", ".gitignore": "sh", ".dockerignore": "sh", ".npmrc": "sh", ".editorconfig": "toml" };

/** The family a file's path is highlighted as, or null for plain text. */
export function langOf(path: string): string | null {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (BY_NAME[name]) return BY_NAME[name];
  if (name.startsWith("dockerfile")) return "docker";
  if (name.startsWith(".env")) return "sh";
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
  return BY_EXT[ext] ?? null;
}

/** A fence's language (```ts) to a family. */
export function langOfFence(lang: string): string | null {
  const l = lang.toLowerCase();
  const alias: Record<string, string> = { typescript: "js", javascript: "js", shell: "sh", console: "sh", python: "py", ruby: "rb", golang: "c", rust: "c", kotlin: "c", java: "c", csharp: "c", dockerfile: "docker", yml: "yaml", postgres: "sql", postgresql: "sql", html: "html", xml: "html" };
  return alias[l] ?? BY_EXT[l] ?? (LANGS[l] ? l : null);
}

/** Highlighting stops above these: the view stays fast on generated files. */
export const HIGHLIGHT_MAX_LINES = 20_000;
export const HIGHLIGHT_MAX_CHARS = 1_500_000;
const LONG_LINE = 2_000;

type State = { block?: string; quote?: string } | null;

const isWord = (ch: string) => /[\w$]/.test(ch);

function tokenizeLine(l: Lang, line: string, state: State): { tokens: Token[]; state: State } {
  const out: Token[] = [];
  const push = (k: Tok | null, t: string) => {
    if (!t) return;
    const last = out[out.length - 1];
    if (last && last[0] === k) last[1] += t;
    else out.push([k, t]);
  };
  let i = 0;
  // Carried over: inside a block comment or a multi-line string.
  if (state?.block) {
    const end = line.indexOf(state.block);
    if (end < 0) return { tokens: [["c", line]], state };
    push("c", line.slice(0, end + state.block.length));
    i = end + state.block.length;
    state = null;
  } else if (state?.quote) {
    const end = closeAt(line, 0, state.quote);
    if (end < 0) return { tokens: [["s", line]], state };
    push("s", line.slice(0, end));
    i = end;
    state = null;
  }
  if (line.length > LONG_LINE) {
    push(null, line.slice(i));
    return { tokens: out, state };
  }
  while (i < line.length) {
    const rest = line.slice(i);
    const ch = line[i]!;
    // comments
    const lc = l.line.find((s) => rest.startsWith(s) && (s !== "#" || l !== LANGS.sh || i === 0 || /\s/.test(line[i - 1]!)));
    if (lc) {
      push("c", rest);
      break;
    }
    if (l.block && rest.startsWith(l.block[0])) {
      const end = line.indexOf(l.block[1], i + l.block[0].length);
      if (end < 0) {
        push("c", rest);
        return { tokens: out, state: { block: l.block[1] } };
      }
      push("c", line.slice(i, end + l.block[1].length));
      i = end + l.block[1].length;
      continue;
    }
    // strings
    if (l.triple && (rest.startsWith('"""') || rest.startsWith("'''"))) {
      const q = rest.slice(0, 3);
      const end = line.indexOf(q, i + 3);
      if (end < 0) {
        push("s", rest);
        return { tokens: out, state: { quote: q } };
      }
      push("s", line.slice(i, end + 3));
      i = end + 3;
      continue;
    }
    if (l.quotes.includes(ch)) {
      const end = closeAt(line, i + 1, ch);
      if (end < 0) {
        push("s", rest);
        if (l.multi?.includes(ch)) return { tokens: out, state: { quote: ch } };
        break;
      }
      // A JSON key: a string followed by a colon.
      const isKey = l === LANGS.json && /^\s*:/.test(line.slice(end));
      push(isKey ? "a" : "s", line.slice(i, end));
      i = end;
      continue;
    }
    // marks: decorators, variables, directives, colours
    if (l.marks && (i === 0 || !isWord(line[i - 1]!))) {
      const m = l.marks.exec(rest);
      if (m) {
        push("m", m[0]);
        i += m[0].length;
        continue;
      }
    }
    // numbers
    if (/[0-9]/.test(ch) && (i === 0 || !isWord(line[i - 1]!))) {
      const m = /^(?:0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)n?/.exec(rest)!;
      push("n", m[0]);
      i += m[0].length;
      continue;
    }
    // words
    if (/[A-Za-z_$]/.test(ch)) {
      const m = (l === LANGS.css ? /^[A-Za-z_$][\w$-]*/ : /^[A-Za-z_$][\w$]*[?!]?/).exec(rest)!;
      let w = m[0];
      if (w.endsWith("?") || w.endsWith("!")) w = l === LANGS.rb ? w : w.slice(0, -1);
      const key = l === LANGS.sql || l === LANGS.docker ? (l === LANGS.sql ? w.toLowerCase() : w) : w;
      const after = line.slice(i + w.length);
      const prev = line.slice(0, i).trimEnd();
      let k: Tok | null = null;
      if (l.keywords.has(key) && !prev.endsWith(".")) k = "k";
      else if (l.consts?.has(w)) k = "n";
      else if (l === LANGS.css && /^\s*:/.test(after) && (!prev || /[{;]$/.test(prev))) k = "a";
      else if (l.types && /^[A-Z]/.test(w) && /[a-z]/.test(w)) k = "t";
      else if (/^\s*\(/.test(after)) k = "f";
      else if ((l === LANGS.yaml || l === LANGS.toml) && /^\s*[:=]/.test(after) && !prev.replace(/^[\s-]*/, "")) k = "a";
      push(k, w);
      i += w.length;
      continue;
    }
    push(/[{}()[\];,.:=<>+\-*/%&|^!?~]/.test(ch) ? "p" : null, ch);
    i++;
  }
  return { tokens: out, state };
}

/** The index just past the closing quote (escapes respected), or -1 when the line ends inside the string. */
function closeAt(line: string, from: number, quote: string): number {
  for (let j = from; j < line.length; j++) {
    if (line[j] === "\\") j++;
    else if (line.startsWith(quote, j)) return j + quote.length;
  }
  return -1;
}

const TAG = /^(<\/?)([A-Za-z][\w:.-]*)/;
function tokenizeHtml(line: string, state: State): { tokens: Token[]; state: State } {
  const out: Token[] = [];
  let i = 0;
  if (state?.block) {
    const end = line.indexOf("-->");
    if (end < 0) return { tokens: [["c", line]], state };
    out.push(["c", line.slice(0, end + 3)]);
    i = end + 3;
    state = null;
  }
  let inTag = !!state?.quote;
  while (i < line.length) {
    const rest = line.slice(i);
    if (!inTag && rest.startsWith("<!--")) {
      const end = line.indexOf("-->", i + 4);
      if (end < 0) {
        out.push(["c", rest]);
        return { tokens: out, state: { block: "-->" } };
      }
      out.push(["c", line.slice(i, end + 3)]);
      i = end + 3;
      continue;
    }
    const t = !inTag && TAG.exec(rest);
    if (t) {
      out.push(["p", t[1]!], ["k", t[2]!]);
      i += t[0].length;
      inTag = true;
      continue;
    }
    if (inTag) {
      const ch = line[i]!;
      if (ch === ">" || rest.startsWith("/>")) {
        const s = ch === ">" ? ">" : "/>";
        out.push(["p", s]);
        i += s.length;
        inTag = false;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const end = closeAt(line, i + 1, ch);
        const stop = end < 0 ? line.length : end;
        out.push(["s", line.slice(i, stop)]);
        i = stop;
        continue;
      }
      const a = /^[\w:@.-]+/.exec(rest);
      if (a) {
        out.push(["a", a[0]]);
        i += a[0].length;
        continue;
      }
      out.push([null, ch]);
      i++;
      continue;
    }
    const next = line.indexOf("<", i + 1);
    const stop = next < 0 ? line.length : next;
    out.push([null, line.slice(i, stop)]);
    i = stop;
  }
  return { tokens: out, state: inTag ? { quote: ">" } : null };
}

function tokenizeMd(line: string, state: State): { tokens: Token[]; state: State } {
  if (/^\s*(```|~~~)/.test(line)) return { tokens: [["m", line]], state: state?.block ? null : { block: "```" } };
  if (state?.block) return { tokens: [["s", line]], state };
  if (/^#{1,6}\s/.test(line)) return { tokens: [["k", line]], state };
  const out: Token[] = [];
  const re = /(`[^`]+`)|(\[[^\]]*\]\([^)]*\))|(\*\*[^*]+\*\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    if (m.index > last) out.push([null, line.slice(last, m.index)]);
    out.push([m[1] ? "s" : m[2] ? "f" : "t", m[0]]);
    last = re.lastIndex;
  }
  if (last < line.length) out.push([null, line.slice(last)]);
  return { tokens: out, state };
}

/** Every line of a file as tokens, or null when the file is plain text for the view (unknown language, too large). */
export function highlight(lines: string[], lang: string | null): Token[][] | null {
  if (!lang || lines.length > HIGHLIGHT_MAX_LINES) return null;
  let chars = 0;
  for (const l of lines) chars += l.length;
  if (chars > HIGHLIGHT_MAX_CHARS) return null;
  const out: Token[][] = [];
  let state: State = null;
  for (const line of lines) {
    const r: { tokens: Token[]; state: State } = lang === "html" ? tokenizeHtml(line, state) : lang === "md" ? tokenizeMd(line, state) : LANGS[lang] ? tokenizeLine(LANGS[lang]!, line, state) : { tokens: [[null, line]] as Token[], state: null };
    out.push(r.tokens);
    state = r.state;
  }
  return out;
}

/** The colour of each kind of token (Tailwind classes; readable on the light code background). */
export const TOKEN_CLASS: Record<Tok, string> = {
  c: "text-[#7b7491] italic",
  s: "text-[#0b7a3e]",
  k: "text-[#7524f5] font-semibold",
  n: "text-[#b4570a]",
  t: "text-[#0f6fb5]",
  f: "text-[#3d3ab8]",
  p: "text-[#6b6580]",
  a: "text-[#a1366e]",
  m: "text-[#b4570a]",
};
