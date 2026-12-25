import type { MapNodeKind, MapNodeViewDto } from "@atlas/shared";
import type { MapModel } from "./model";

/**
 * The rest layout: where every node sits when nobody touches the map.
 *
 * Nested and deterministic. Children stand on rings around their parent and are smaller than it; the whole
 * subtree of a node fits into a disc of TERRITORY × its radius, whatever is inside. So:
 *   - the same model always gives the same picture (no random start, no relaxation that could end differently);
 *   - nothing overlaps, and nothing has to move when a level appears or disappears with the zoom;
 *   - how far the eye must zoom to see a level depends only on its depth, never on how big the project is.
 * Positions a person chose replace the computed offset of that node (its subtree comes along).
 */
export const ROOT_RADIUS = 64;
/** A subtree never reaches further than this many radii of its node. */
export const TERRITORY = 4.4;
/** Room a node without children needs around itself (the ball and its name). */
const LEAF = 1.55;
/** Where the first ring may start (the parent's ball and a gap). */
const INNER = 1.22;
const GAP = 1.08;
const TAU = Math.PI * 2;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** A child's radius in units of its parent's, before the fit: by kind, then by how much it holds or weighs. */
const BASE: Partial<Record<MapNodeKind, [min: number, span: number]>> = {
  source: [0.56, 0],
  dir: [0.34, 0.14],
  file: [0.14, 0.07],
  submodule: [0.17, 0],
  group: [0.26, 0],
  // Architecture (stage 4): components are the large balls, their parts the small ones; size follows the code inside.
  app: [0.4, 0.12],
  service: [0.4, 0.12],
  package: [0.3, 0.12],
  database: [0.36, 0],
  api: [0.2, 0.1],
  module: [0.22, 0.14],
};
const OTHER: [number, number] = [0.4, 0];

export interface MapLayout {
  /** World radius. */
  r: Float64Array;
  /** Rest position, world. */
  x: Float64Array;
  y: Float64Array;
  /** Offset of the rest position from the parent's (world). */
  ox: Float64Array;
  oy: Float64Array;
  /** Radius of the disc the subtree stays in, in units of r. */
  reach: Float64Array;
  minRadius: number;
  /** Radius of the disc that holds everything, around the origin. */
  extent: number;
}

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}

export function layoutMap(m: MapModel, view: Record<string, MapNodeViewDto> = {}): MapLayout {
  const n = m.n;
  const reach = new Float64Array(n);
  const rel = new Float64Array(n); // radius in units of the parent's radius, after the fit
  const ux = new Float64Array(n); // offset in units of the parent's radius
  const uy = new Float64Array(n);
  const t = new Float64Array(n); // scratch: territory of a child in units of the parent's radius, before the fit
  const firstRing = new Uint8Array(n); // 1: stands on its parent's first ring
  const order: number[] = [];

  // Bottom-up (children come after parents in the model): a node's reach needs the reach of its children.
  for (let i = n - 1; i >= 0; i--) {
    const from = m.childStart[i]!, to = m.childStart[i + 1]!;
    if (from === to) {
      reach[i] = LEAF;
      continue;
    }
    // Weights among siblings: a folder by what it holds, a file by its size.
    let maxBelow = 1, maxSize = 1, maxFiles = 1;
    for (let c = from; c < to; c++) {
      const k = m.childList[c]!;
      if (m.kind[k] === "dir") maxBelow = Math.max(maxBelow, m.below[k]!);
      else if (m.kind[k] === "file") maxSize = Math.max(maxSize, m.meta[k]?.size ?? 0);
      else maxFiles = Math.max(maxFiles, m.meta[k]?.files ?? 0);
    }
    order.length = 0;
    for (let c = from; c < to; c++) {
      const k = m.childList[c]!;
      const [min, span] = BASE[m.kind[k]!] ?? OTHER;
      const weight = m.kind[k] === "dir" ? Math.log1p(m.below[k]!) / Math.log1p(maxBelow) : m.kind[k] === "file" ? Math.log1p(m.meta[k]?.size ?? 0) / Math.log1p(maxSize) : Math.log1p(m.meta[k]?.files ?? 0) / Math.log1p(maxFiles);
      rel[k] = min + span * weight;
      t[k] = rel[k]! * reach[k]!;
      order.push(k);
    }
    // Largest territories on the inner rings; ties keep the model's order (folders, then files by name).
    order.sort((a, b) => t[b]! - t[a]!);

    const phase = hash(m.id[i]!) * TAU;
    // Packs the children on rings with their territories scaled by s; returns the outer radius. place: write offsets.
    const pack = (s: number, place: boolean) => {
      let inner = INNER, outer = INNER, at = 0, ring = 0;
      while (at < order.length) {
        const big = t[order[at]!]! * s;
        const R = inner + big;
        let used = 0, end = at;
        while (end < order.length) {
          const need = 2 * Math.asin(Math.min(1, (t[order[end]!]! * s) / R)) * GAP;
          if (used + need > TAU && end > at) break;
          used += need;
          end++;
        }
        if (place) {
          const spare = Math.max(0, TAU - used) / (end - at);
          let a = phase + ring * GOLDEN;
          for (let j = at; j < end; j++) {
            const k = order[j]!;
            const need = 2 * Math.asin(Math.min(1, (t[k]! * s) / R)) * GAP + spare;
            a += need / 2;
            ux[k] = Math.cos(a) * R;
            uy[k] = Math.sin(a) * R;
            firstRing[k] = ring === 0 ? 1 : 0;
            a += need / 2;
          }
        }
        outer = R + big;
        inner = R + big * 0.92;
        at = end;
        ring++;
      }
      return outer;
    };
    let s = 1;
    if (pack(1, false) > TERRITORY) {
      let lo = 0, hi = 1;
      for (let it = 0; it < 22; it++) {
        const mid = (lo + hi) / 2;
        if (pack(mid, false) > TERRITORY) hi = mid;
        else lo = mid;
      }
      s = lo;
    }
    reach[i] = Math.max(LEAF, pack(s, true));
    for (const k of order) rel[k]! *= s;
  }

  const r = new Float64Array(n), x = new Float64Array(n), y = new Float64Array(n), ox = new Float64Array(n), oy = new Float64Array(n);
  let roots = 0;
  for (let i = 0; i < n; i++) if (m.parent[i]! < 0) roots++;
  let rootNo = 0, minRadius = Infinity, extent = 0;
  for (let i = 0; i < n; i++) {
    const p = m.parent[i]!;
    const mine = view[m.id[i]!];
    if (p < 0) {
      r[i] = ROOT_RADIUS;
      // Several roots (not the case today): on a ring wide enough for their territories.
      const ringR = roots > 1 ? (ROOT_RADIUS * TERRITORY * 1.05) / Math.sin(Math.PI / roots) : 0;
      const a = (rootNo++ / roots) * TAU;
      ox[i] = mine?.x !== undefined && mine.y !== undefined ? mine.x * r[i]! : Math.cos(a) * ringR;
      oy[i] = mine?.x !== undefined && mine.y !== undefined ? mine.y * r[i]! : Math.sin(a) * ringR;
      x[i] = ox[i]!;
      y[i] = oy[i]!;
    } else {
      r[i] = r[p]! * rel[i]!;
      const placed = mine?.x !== undefined && mine.y !== undefined;
      ox[i] = (placed ? mine.x! : ux[i]!) * r[p]!;
      oy[i] = (placed ? mine.y! : uy[i]!) * r[p]!;
      x[i] = x[p]! + ox[i]!;
      y[i] = y[p]! + oy[i]!;
    }
    // Rings may be turned freely. Turn this node's rings so that the line to its own parent leaves through the
    // widest gap of the first ring, not across a child standing there.
    const from = m.childStart[i]!, to = m.childStart[i + 1]!;
    if (p >= 0 && to - from > 0) {
      // By the computed direction, not a place the person chose: moving a node never turns what is inside it.
      const back = Math.atan2(-uy[i]!, -ux[i]!);
      const angles: number[] = [];
      for (let c = from; c < to; c++) if (firstRing[m.childList[c]!]) angles.push(Math.atan2(uy[m.childList[c]!]!, ux[m.childList[c]!]!));
      angles.sort((a, b) => a - b);
      let gap = -1, mid = 0;
      for (let j = 0; j < angles.length; j++) {
        const a = angles[j]!, b = j + 1 < angles.length ? angles[j + 1]! : angles[0]! + TAU;
        if (b - a > gap) {
          gap = b - a;
          mid = (a + b) / 2;
        }
      }
      const turn = back - mid, cos = Math.cos(turn), sin = Math.sin(turn);
      for (let c = from; c < to; c++) {
        const k = m.childList[c]!;
        const X = ux[k]!, Y = uy[k]!;
        ux[k] = X * cos - Y * sin;
        uy[k] = X * sin + Y * cos;
      }
    }
    if (r[i]! < minRadius) minRadius = r[i]!;
    const far = Math.hypot(x[i]!, y[i]!) + r[i]! * LEAF;
    if (far > extent) extent = far;
  }
  return { r, x, y, ox, oy, reach, minRadius: n ? minRadius : ROOT_RADIUS, extent: n ? extent : ROOT_RADIUS };
}

/** Moves the rest position of node i by (dx, dy), with everything under it. */
export function shiftSubtree(m: MapModel, l: MapLayout, i: number, dx: number, dy: number) {
  l.ox[i]! += dx;
  l.oy[i]! += dy;
  const stack = [i];
  while (stack.length) {
    const k = stack.pop()!;
    l.x[k]! += dx;
    l.y[k]! += dy;
    for (let c = m.childStart[k]!; c < m.childStart[k + 1]!; c++) stack.push(m.childList[c]!);
  }
}
