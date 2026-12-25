// A line diff (Myers, O((N+M)·D)) shown to the owner when a task's changes are reviewed (stage 7).
// The text of both versions comes from GitHub when asked; Atlas keeps none of it.

export type DiffLine = [" " | "+" | "-", string];
export interface Hunk {
  /** First line in the old and the new text (1-based), and how many lines of each the hunk covers. */
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

/** Beyond this many differing lines the diff is not worked out (a generated or rewritten file). */
export const DIFF_MAX_EDITS = 4000;

/** The edit script: for each line of either text, kept, added or removed. Null when it would be too long. */
export function editScript(a: string[], b: string[], maxD = DIFF_MAX_EDITS): DiffLine[] | null {
  const n = a.length, m = b.length, max = Math.min(n + m, maxD);
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = -1;
  outer: for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1]! < v[off + k + 1]!) ? v[off + k + 1]! : v[off + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) x++, y++;
      v[off + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break outer;
      }
    }
  }
  if (found < 0) return null;
  // Walk back through the trace.
  const out: DiffLine[] = [];
  let x = n, y = m;
  for (let d = found; d > 0; d--) {
    const vd = trace[d]!;
    const k = x - y;
    const prevK = k === -d || (k !== d && vd[off + k - 1]! < vd[off + k + 1]!) ? k + 1 : k - 1;
    const px = vd[off + prevK]!, py = px - prevK;
    while (x > px && y > py) out.push([" ", a[--x]!]), y--;
    if (x === px) out.push(["+", b[--y]!]);
    else out.push(["-", a[--x]!]);
  }
  while (x > 0 && y > 0) out.push([" ", a[--x]!]), y--;
  return out.reverse();
}

const lines = (t: string) => {
  if (t === "") return [];
  const l = t.split("\n");
  if (l[l.length - 1] === "") l.pop();
  return l;
};

/** Hunks with `context` unchanged lines around each change; null when the diff is too long to work out. */
export function diffHunks(oldText: string, newText: string, context = 3): { hunks: Hunk[]; additions: number; deletions: number } | null {
  const script = editScript(lines(oldText), lines(newText));
  if (!script) return null;
  const hunks: Hunk[] = [];
  let oi = 1, ni = 1, additions = 0, deletions = 0;
  const at: { o: number; n: number }[] = [];
  for (const [op] of script) {
    at.push({ o: oi, n: ni });
    if (op !== "+") oi++;
    if (op !== "-") ni++;
    if (op === "+") additions++;
    if (op === "-") deletions++;
  }
  let i = 0;
  while (i < script.length) {
    if (script[i]![0] === " ") {
      i++;
      continue;
    }
    let start = Math.max(0, i - context), end = i;
    // Extend while the next change is within 2·context unchanged lines.
    for (;;) {
      while (end < script.length && script[end]![0] !== " ") end++;
      let j = end;
      while (j < script.length && script[j]![0] === " " && j - end < 2 * context) j++;
      if (j < script.length && script[j]![0] !== " ") end = j;
      else break;
    }
    const stop = Math.min(script.length, end + context);
    const slice = script.slice(start, stop);
    hunks.push({
      oldStart: at[start]!.o,
      newStart: at[start]!.n,
      oldLines: slice.filter((l) => l[0] !== "+").length,
      newLines: slice.filter((l) => l[0] !== "-").length,
      lines: slice,
    });
    i = stop;
  }
  return { hunks, additions, deletions };
}
