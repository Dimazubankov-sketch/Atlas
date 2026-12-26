import type { MapDto, MapEdgeKind, MapNodeKind, MapNodeMeta } from "@atlas/shared";

/**
 * The map's working copy of the logical model: flat arrays, parents before children, children of a node stored
 * together (CSR). It adds only one thing the server did not send: display groups. A folder with very many entries
 * shows the first ones and a «ещё N» node that holds the rest (split further into numbered parts when the rest is
 * itself too long), so no level of the map ever has more than GROUP_MAX nodes. A group is a way to look at a folder, not a thing in the repository: it has no
 * path, its id names the folder it belongs to, and it is never sent to the server as part of the model.
 */
export const GROUP_MAX = 40;

export interface MapLink {
  a: number;
  b: number;
  kind: Exclude<MapEdgeKind, "contains">;
  /** How many places in the code show the relation (1 when unknown). */
  w: number;
  /** A conclusion of the analysis, not a fact read from the code. */
  inferred: boolean;
  /** The sum of the relations between the parts of two components: drawn while the parts are not shown. */
  rollup: boolean;
}

export interface MapModel {
  n: number;
  id: string[];
  kind: MapNodeKind[];
  label: string[];
  meta: (MapNodeMeta | undefined)[];
  /** Layout parent (-1: a root). For a group: the folder it continues. */
  parent: Int32Array;
  depth: Uint16Array;
  /** Children of node i: childList[childStart[i] … childStart[i + 1]). */
  childStart: Int32Array;
  childList: Int32Array;
  /** Real nodes below (groups not counted): how much a folder holds. */
  below: Int32Array;
  /** Real direct children (for a group: how many entries it stands for, nested groups included). */
  count: Int32Array;
  links: MapLink[];
  index: Map<string, number>;
  /** The source node each node belongs to (-1: none), for Git locations. */
  source: Int32Array;
}

const RANK: Partial<Record<MapNodeKind, number>> = { source: 0, app: 1, service: 1.1, package: 1.2, database: 1.3, api: 1.6, module: 1.8, dir: 2, submodule: 3, file: 3, group: 9 };
const rank = (k: MapNodeKind) => RANK[k] ?? 1;
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export function buildModel(dto: MapDto): MapModel {
  const src = dto.nodes;
  const kids: number[][] = src.map(() => []);
  const roots: number[] = [];
  src.forEach((t, i) => (t[1] >= 0 && t[1] < src.length && t[1] !== i ? kids[t[1]]!.push(i) : roots.push(i)));
  // Real nodes below each one (the list is parent-first, so one pass from the end is enough).
  const belowSrc = new Int32Array(src.length);
  for (let i = src.length - 1; i >= 0; i--) {
    const p = src[i]![1];
    if (p >= 0 && p < i) belowSrc[p]! += belowSrc[i]! + 1;
  }
  // Order inside a parent: repositories and components, then folders (larger first), then files by name.
  const order = (a: number, b: number) => {
    const A = src[a]!, B = src[b]!;
    // Folders: larger first. Parts of an architecture: those with more code first.
    return rank(A[2]) - rank(B[2]) || (A[2] === "dir" ? belowSrc[b]! - belowSrc[a]! : (B[4]?.files ?? 0) - (A[4]?.files ?? 0)) || collator.compare(A[3], B[3]);
  };

  const id: string[] = [], kind: MapNodeKind[] = [], label: string[] = [], meta: (MapNodeMeta | undefined)[] = [];
  const parent: number[] = [], depth: number[] = [], below: number[] = [], count: number[] = [], sourceOf: number[] = [];
  const childLists: number[][] = [];
  const mapped = new Int32Array(src.length).fill(-1);

  const add = (i: string, k: MapNodeKind, l: string, m: MapNodeMeta | undefined, p: number, b: number, c: number) => {
    const at = id.length;
    id.push(i); kind.push(k); label.push(l); meta.push(m); parent.push(p);
    depth.push(p < 0 ? 0 : depth[p]! + 1);
    below.push(b); count.push(c);
    sourceOf.push(k === "source" ? at : p < 0 ? -1 : sourceOf[p]!);
    childLists.push([]);
    if (p >= 0) childLists[p]!.push(at);
    return at;
  };

  // Iterative; a frame is (new parent index, original children to place under it, the real owner, group nesting).
  // A long list becomes its first entries and one «ещё N» group. Inside a group the entries stand directly while
  // they fit; otherwise the group holds numbered sub-groups («№ 40–79»), balanced, so even a folder with tens of
  // thousands of entries is two or three levels deep, never a chain.
  // Group ids are numbered per owner in the order they are made, which the sorted model fixes.
  const groupNo = new Map<string, number>();
  const groupId = (owner: string) => {
    const no = groupNo.get(owner) ?? 0;
    groupNo.set(owner, no + 1);
    return `atlas:group/${owner.slice(owner.indexOf("/") + 1, owner.indexOf("/") + 37)}/${no}`;
  };
  const place = (parentAt: number, list: number[], owner: string) => {
    const stack: { at: number; list: number[]; owner: string; inGroup: boolean; base: number }[] = [{ at: parentAt, list, owner, inGroup: false, base: 0 }];
    while (stack.length) {
      const f = stack.pop()!;
      const later: typeof stack = [];
      const real = (o: number) => {
        const t = src[o]!;
        const at = add(t[0], t[2], t[3], t[4], f.at, belowSrc[o]!, kids[o]!.length);
        mapped[o] = at;
        if (kids[o]!.length) {
          later.push({ at, list: kids[o]!.sort(order), owner: t[0], inGroup: false, base: 0 });
        }
      };
      const group = (part: number[], label: string, base: number) => {
        const at = add(groupId(f.owner), "group", label, undefined, f.at, part.reduce((s, o) => s + belowSrc[o]! + 1, 0), part.length);
        later.push({ at, list: part, owner: f.owner, inGroup: true, base });
      };
      if (f.list.length <= GROUP_MAX) f.list.forEach(real);
      else if (!f.inGroup) {
        f.list.slice(0, GROUP_MAX - 1).forEach(real);
        const rest = f.list.slice(GROUP_MAX - 1);
        group(rest, `ещё ${rest.length}`, GROUP_MAX - 1);
      } else {
        // The smallest power of GROUP_MAX that splits this list into at most GROUP_MAX parts.
        let size = GROUP_MAX;
        while (size * GROUP_MAX < f.list.length) size *= GROUP_MAX;
        for (let i = 0; i < f.list.length; i += size) {
          const part = f.list.slice(i, i + size);
          group(part, `№ ${f.base + i + 1}–${f.base + i + part.length}`, f.base + i);
        }
      }
      // Reverse: the stack pops the first child's subtree first (keeps subtrees contiguous; not required, only tidy).
      for (let i = later.length - 1; i >= 0; i--) stack.push(later[i]!);
    }
  };
  for (const r of roots.every(i=>src[i]![2]==="doc")?roots:roots.sort(order)) {
    const t = src[r]!;
    const at = add(t[0], t[2], t[3], t[4], -1, belowSrc[r]!, kids[r]!.length);
    mapped[r] = at;
    place(at, kids[r]!.sort(order), t[0]);
  }

  const n = id.length;
  const childStart = new Int32Array(n + 1);
  const childList = new Int32Array(Math.max(0, n - roots.length));
  let w = 0;
  for (let i = 0; i < n; i++) {
    childStart[i] = w;
    for (const c of childLists[i]!) childList[w++] = c;
  }
  childStart[n] = w;
  const links: MapLink[] = [];
  for (const [a, b, k, meta] of dto.edges) {
    const A = mapped[a] ?? -1, B = mapped[b] ?? -1;
    if (A >= 0 && B >= 0 && A !== B) links.push({ a: A, b: B, kind: k, w: meta?.w ?? 1, inferred: !!meta?.inferred, rollup: !!meta?.rollup });
  }
  return {
    n, id, kind, label, meta,
    parent: Int32Array.from(parent),
    depth: Uint16Array.from(depth),
    childStart, childList,
    below: Int32Array.from(below),
    count: Int32Array.from(count),
    links,
    index: new Map(id.map((v, i) => [v, i])),
    source: Int32Array.from(sourceOf),
  };
}

/** Path of a file or folder inside its repository (labels from the source down; groups are not part of a path). */
export function pathOf(m: MapModel, i: number): string {
  const parts: string[] = [];
  for (let c = i; c >= 0 && m.kind[c] !== "source" && m.kind[c] !== "project"; c = m.parent[c]!) if (m.kind[c] !== "group") parts.push(m.label[c]!);
  return parts.reverse().join("/");
}

/** The real container of a node: its parent, skipping display groups. */
export function realParent(m: MapModel, i: number): number {
  let p = m.parent[i]!;
  while (p >= 0 && m.kind[p] === "group") p = m.parent[p]!;
  return p;
}
