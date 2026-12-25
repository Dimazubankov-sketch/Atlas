import { MAP_DEFAULTS, MAP_NODE_SIZE, type MapColor, type MapNodeViewDto, type MapSettings, type MapViewDto } from "@atlas/shared";
import { layoutMap, shiftSubtree, type MapLayout } from "./layout";
import type { MapModel } from "./model";

/**
 * The map engine: camera, level of detail, physics and selection. No DOM here (the renderer draws what this holds,
 * the view feeds it pointer events), so it runs the same in a browser, in a test and in a measurement.
 *
 * Level of detail. A node is alive ("on") while it is at least SHOW_PX on screen, its parent is alive and its
 * territory is near the viewport; everything else does not exist for physics or drawing. Zooming in makes the next
 * level large enough and it blooms out of its parent; zooming out folds it back. A hard budget bounds how many
 * nodes may be alive at once, whatever the project's size.
 *
 * Physics. Every node is tied by a damped spring to where it should be relative to its parent (the rest layout).
 * At rest all forces are zero and the picture is exactly the layout: no drift, no jitter, nothing to collide.
 * Dragging a node breaks that balance: its children trail behind with a lag, their children later still; the
 * tension also runs up the chain (the parent gives way by a quarter, the grandparent by a sixteenth), and the
 * parent's other children follow it. Releasing writes the new rest position, the net settles.
 */
const SHOW_PX = 2.4;
const HIDE_PX = 1.9;
/** A node is never drawn larger than this (the project a little more); the user's size factor comes on top. */
export const MAX_PX = 72;
export const MAX_PX_ROOT = 86;
const K_FOLLOW = 120; // s⁻²: a child towards its place by its parent
const K_UP = K_FOLLOW / 3; // the dragged chain pulling its ancestors
const K_LINK = 14; // non-containment relations (weak, both ways)
const DAMPING = 10.5; // s⁻¹: a little under critical, so the net overshoots slightly and settles
const STEP = 1 / 120;
const FADE_IN = 0.24;
const FADE_OUT = 0.16;

export interface Inset {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export class MapEngine {
  layout: MapLayout;
  // camera: world point at the centre of the free area, and the scale
  cx = 0;
  cy = 0;
  k = 1;
  w = 1;
  h = 1;
  inset: Inset = { left: 0, top: 0, right: 0, bottom: 0 };
  kMin = 0.1;
  kMax = 100;

  readonly px: Float64Array;
  readonly py: Float64Array;
  private readonly vx: Float64Array;
  private readonly vy: Float64Array;
  private readonly fx: Float64Array;
  private readonly fy: Float64Array;
  /** 0…1: how much of the node is there (appearing, leaving). */
  readonly alpha: Float32Array;
  /** 0 off · 1 alive · 2 leaving. */
  readonly on: Uint8Array;
  /** Alive and leaving nodes, parents before children: the draw order. */
  active: number[] = [];
  /** How many are alive (leaving ones not counted). */
  alive = 0;

  readonly color: (MapColor | undefined)[];
  readonly sizeMul: Float32Array;
  /** 0 default · 1 hidden · 2 shown. */
  readonly labelPref: Uint8Array;
  settings: Required<Omit<MapSettings, "camera" | "cameraArch" | "layer">> = { ...MAP_DEFAULTS };

  selected = -1;
  hover = -1;
  dragging = -1;
  /** Nodes related to the selected one (parent, children, linked). */
  related = new Set<number>();
  /** The system asks for less motion: no idle drift, no springs, no flights. */
  reducedMotion = false;
  /** Fewer alive nodes and labels (phones). */
  budget = 1400;
  /** Quiet mode: the panel is open or the person is doing something. */
  calm = 0;
  /** Smoothed gain of the idle motion, 0…1 (the renderer multiplies its drift by it). */
  ambient = 0;
  time = 0;

  private grabX = 0;
  private grabY = 0;
  private dragVX = 0;
  private dragVY = 0;
  private dragLast = 0;
  private fly: { t: number; dur: number; k0: number; k1: number; tx: number; ty: number; sx: number; sy: number } | null = null;
  private zoom: { k: number; wx: number; wy: number; sx: number; sy: number } | null = null;
  private fling: { vx: number; vy: number } | null = null;
  private readonly roots: number[] = [];
  private readonly seen: Int32Array;
  private stamp = 0;
  /** Real seconds since the first tick (the hand's speed); `time` runs at the chosen speed (idle drift). */
  private clock = 0;
  private dirty = true;
  private moving = false;
  private fading = false;
  private last = 0;

  constructor(
    readonly model: MapModel,
    view: MapViewDto = { settings: {}, nodes: {} },
  ) {
    const n = model.n;
    this.layout = layoutMap(model, view.nodes);
    this.px = Float64Array.from(this.layout.x);
    this.py = Float64Array.from(this.layout.y);
    this.vx = new Float64Array(n);
    this.vy = new Float64Array(n);
    this.fx = new Float64Array(n);
    this.fy = new Float64Array(n);
    this.alpha = new Float32Array(n);
    this.on = new Uint8Array(n);
    this.color = new Array(n);
    this.sizeMul = new Float32Array(n).fill(1);
    this.labelPref = new Uint8Array(n);
    this.seen = new Int32Array(n);
    for (let i = 0; i < n; i++) if (model.parent[i]! < 0) this.roots.push(i);
    for (const [id, v] of Object.entries(view.nodes)) {
      const i = model.index.get(id);
      if (i !== undefined) this.applyNodeView(i, v);
    }
    this.setSettings(view.settings);
  }

  // ───────────────────────────────── view settings ─────────────────────────────────

  private applyNodeView(i: number, v: MapNodeViewDto) {
    this.color[i] = v.color;
    this.sizeMul[i] = v.size === undefined ? 1 : Math.min(MAP_NODE_SIZE.max, Math.max(MAP_NODE_SIZE.min, v.size));
    this.labelPref[i] = v.label === undefined ? 0 : v.label ? 2 : 1;
  }

  setSettings(s: MapSettings) {
    const { camera: _camera, cameraArch: _cameraArch, layer: _layer, ...rest } = s;
    this.settings = { ...this.settings, ...rest };
    this.wake();
  }

  setNodeColor(i: number, c: MapColor | undefined) {
    this.color[i] = c;
    this.wake();
  }
  setNodeSize(i: number, f: number) {
    this.sizeMul[i] = Math.min(MAP_NODE_SIZE.max, Math.max(MAP_NODE_SIZE.min, f));
    this.wake();
  }
  setNodeLabel(i: number, shown: boolean | undefined) {
    this.labelPref[i] = shown === undefined ? 0 : shown ? 2 : 1;
    this.wake();
  }

  /** Motion is allowed: animations on, not the simplified mode, and the system does not ask for less. */
  get animated() {
    return this.settings.animations && !this.reducedMotion;
  }

  /** Forgets every position a person chose: the computed layout again. */
  resetPositions() {
    this.layout = layoutMap(this.model, {});
    this.wake();
  }

  /** Puts node i back where the layout would put it. */
  resetNode(i: number) {
    const fresh = layoutMap(this.model, {});
    // Radii do not depend on positions, so the computed offset of this node is the same in both layouts.
    shiftSubtree(this.model, this.layout, i, fresh.ox[i]! - this.layout.ox[i]!, fresh.oy[i]! - this.layout.oy[i]!);
    this.wake();
  }

  // ───────────────────────────────── camera ─────────────────────────────────

  get viewX() {
    return this.inset.left + (this.w - this.inset.left - this.inset.right) / 2;
  }
  get viewY() {
    return this.inset.top + (this.h - this.inset.top - this.inset.bottom) / 2;
  }
  sx(wx: number) {
    return (wx - this.cx) * this.k + this.viewX;
  }
  sy(wy: number) {
    return (wy - this.cy) * this.k + this.viewY;
  }
  wx(sx: number) {
    return (sx - this.viewX) / this.k + this.cx;
  }
  wy(sy: number) {
    return (sy - this.viewY) / this.k + this.cy;
  }

  /** Radius on screen, capped: a node never grows past its largest size however far the camera zooms in. */
  screenRadius(i: number) {
    return Math.min(this.layout.r[i]! * this.k, this.model.parent[i]! < 0 ? MAX_PX_ROOT : MAX_PX) * this.sizeMul[i]!;
  }

  setViewport(w: number, h: number, inset?: Partial<Inset>) {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    if (inset) this.inset = { ...this.inset, ...inset };
    this.limits();
    this.wake();
  }

  /**
   * Moves the free area (a panel opened or closed). What was in its middle glides to the new middle; a flight
   * already under way keeps its target and simply ends in the new middle.
   */
  setInset(inset: Partial<Inset>, animate = true) {
    const vx = this.viewX, vy = this.viewY, wx = this.cx, wy = this.cy;
    this.inset = { ...this.inset, ...inset };
    this.limits();
    const dx = this.viewX - vx, dy = this.viewY - vy;
    if (!dx && !dy) return;
    // Nothing on screen jumps: the picture stays where it is for this frame.
    this.cx += dx / this.k;
    this.cy += dy / this.k;
    if (this.fly) {
      this.fly.sx -= dx;
      this.fly.sy -= dy;
    } else if (animate && this.animated) this.flyTo(wx, wy, this.k, 260);
    else {
      this.cx = wx;
      this.cy = wy;
    }
    this.wake();
  }

  /** The box of the whole map, or of one node with everything under it. */
  private bounds(root = -1) {
    const { x, y, r } = this.layout;
    const parent = this.model.parent;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < this.model.n; i++) {
      if (root >= 0) {
        let a = i;
        while (a >= 0 && a !== root) a = parent[a]!;
        if (a < 0) continue;
      }
      const pad = r[i]! * 1.6;
      if (x[i]! - pad < x0) x0 = x[i]! - pad;
      if (x[i]! + pad > x1) x1 = x[i]! + pad;
      if (y[i]! - pad < y0) y0 = y[i]! - pad;
      if (y[i]! + pad > y1) y1 = y[i]! + pad;
    }
    if (!this.model.n) return { x: 0, y: 0, w: 200, h: 200 };
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
  }

  private fitScale(b = this.bounds()) {
    const fw = this.w - this.inset.left - this.inset.right, fh = this.h - this.inset.top - this.inset.bottom;
    return Math.min((fw * 0.92) / b.w, (fh * 0.86) / b.h);
  }

  private limits() {
    const fit = this.fitScale();
    this.kMin = fit * 0.5;
    // Close enough to read the smallest node; never past what double precision can place (very deep trees).
    this.kMax = Math.min(Math.max(fit * 6, 30 / this.layout.minRadius), fit * 1e11);
  }

  /** «Показать всю карту». */
  /** Shows the whole map, or (root given) one node with everything under it. */
  fit(animate = true, root = -1) {
    const b = this.bounds(root);
    this.limits();
    this.flyTo(b.x, b.y, this.fitScale(b), animate ? 620 : 0);
  }

  getCamera() {
    return { x: this.cx, y: this.cy, k: this.k };
  }
  setCamera(c: { x: number; y: number; k: number }) {
    this.k = Math.min(this.kMax, Math.max(this.kMin, c.k));
    this.cx = c.x;
    this.cy = c.y;
    this.fly = this.zoom = this.fling = null;
    this.wake();
  }

  /** Glides so that world point (tx, ty) ends in the middle at scale k1; the point travels in a straight line on screen. */
  flyTo(tx: number, ty: number, k1: number, dur = 520) {
    k1 = Math.min(this.kMax, Math.max(this.kMin, k1));
    this.zoom = this.fling = null;
    if (!this.animated || dur <= 0) {
      this.k = k1;
      this.cx = tx;
      this.cy = ty;
      this.fly = null;
    } else {
      this.fly = { t: 0, dur: dur / 1000, k0: this.k, k1, tx, ty, sx: (tx - this.cx) * this.k, sy: (ty - this.cy) * this.k };
    }
    this.wake();
  }

  /** Focus on a node: bring it to the middle and, if it is small, close enough to read it and see what it holds. */
  focus(i: number) {
    const r = this.layout.r[i]!;
    const has = this.model.childStart[i + 1]! > this.model.childStart[i]!;
    const want = has ? 54 : 30;
    const cap = this.model.parent[i]! < 0 ? MAX_PX_ROOT : MAX_PX;
    let k1 = this.k;
    if (r * this.k < want) k1 = want / r;
    // Far inside a node (it is drawn at its cap, its real size is much larger): step back out to see its ring.
    else if (r * this.k > cap * 2.2) k1 = (cap * 1.15) / r;
    const ratio = Math.abs(Math.log(k1 / this.k));
    // Its rest place: where it is, or where it will be once it has bloomed out or settled.
    this.flyTo(this.layout.x[i]!, this.layout.y[i]!, k1, Math.min(1100, 420 + 170 * ratio));
  }

  /** Zoom by `factor` keeping the point under (sx, sy) in place. Smooth unless motion is off. */
  zoomAt(sx: number, sy: number, factor: number, smooth = true) {
    this.fly = this.fling = null;
    const from = this.zoom?.k ?? this.k;
    const k1 = Math.min(this.kMax, Math.max(this.kMin, from * factor));
    if (!smooth || !this.animated) {
      const wx = this.wx(sx), wy = this.wy(sy);
      this.k = k1;
      this.cx = wx - (sx - this.viewX) / k1;
      this.cy = wy - (sy - this.viewY) / k1;
      this.zoom = null;
    } else {
      this.zoom = { k: k1, wx: this.wx(sx), wy: this.wy(sy), sx, sy };
    }
    this.wake();
  }

  panBy(dx: number, dy: number) {
    this.fly = this.zoom = this.fling = null;
    this.cx -= dx / this.k;
    this.cy -= dy / this.k;
    this.wake();
  }

  /** The finger left the map while moving: glide on and slow down. */
  throwCamera(vx: number, vy: number) {
    if (!this.animated || Math.hypot(vx, vy) < 60) return;
    this.fling = { vx, vy };
    this.wake();
  }

  /** Two fingers: scale by `factor` about (sx, sy) and move by (dx, dy), at once. */
  pinch(sx: number, sy: number, factor: number, dx: number, dy: number) {
    this.zoomAt(sx, sy, factor, false);
    this.cx -= dx / this.k;
    this.cy -= dy / this.k;
  }

  /** 0 общий · 1 средний · 2 подробный: how deep the readable nodes on screen go. */
  level(): 0 | 1 | 2 {
    let deep = 0;
    for (const i of this.active) if (this.on[i] === 1 && this.model.depth[i]! > deep && this.screenRadius(i) >= 12) deep = this.model.depth[i]!;
    return deep <= 2 ? 0 : deep <= 4 ? 1 : 2;
  }

  // ───────────────────────────────── picking, selection, dragging ─────────────────────────────────

  /** The node under a screen point (the deepest one), or -1. */
  hit(sx: number, sy: number, slack = 3) {
    for (let j = this.active.length - 1; j >= 0; j--) {
      const i = this.active[j]!;
      if (this.on[i] !== 1 || this.alpha[i]! < 0.35) continue;
      const rs = Math.max(this.screenRadius(i), 5) + slack;
      const dx = this.sx(this.px[i]!) - sx, dy = this.sy(this.py[i]!) - sy;
      if (dx * dx + dy * dy <= rs * rs) return i;
    }
    return -1;
  }

  select(i: number) {
    this.selected = i;
    this.related.clear();
    if (i >= 0) {
      const m = this.model;
      if (m.parent[i]! >= 0) this.related.add(m.parent[i]!);
      for (let c = m.childStart[i]!; c < m.childStart[i + 1]!; c++) this.related.add(m.childList[c]!);
      for (const l of m.links) {
        if (l.a === i) this.related.add(l.b);
        else if (l.b === i) this.related.add(l.a);
      }
    }
    this.wake();
  }

  dragStart(i: number, sx: number, sy: number) {
    this.dragging = i;
    this.fly = this.zoom = this.fling = null;
    this.grabX = this.wx(sx) - this.px[i]!;
    this.grabY = this.wy(sy) - this.py[i]!;
    this.vx[i] = this.vy[i] = 0;
    this.dragVX = this.dragVY = 0;
    this.dragLast = this.clock;
    this.wake();
  }

  dragMove(sx: number, sy: number) {
    const i = this.dragging;
    if (i < 0) return;
    const nx = this.wx(sx) - this.grabX, ny = this.wy(sy) - this.grabY;
    const dt = Math.max(1 / 240, this.clock - this.dragLast);
    // Smoothed velocity of the hand, for the short glide after release.
    this.dragVX = this.dragVX * 0.6 + ((nx - this.px[i]!) / dt) * 0.4;
    this.dragVY = this.dragVY * 0.6 + ((ny - this.py[i]!) / dt) * 0.4;
    this.dragLast = this.clock;
    this.px[i] = nx;
    this.py[i] = ny;
    this.wake();
  }

  /**
   * Lets the node go where it is (a fast hand carries it a little further) and makes that its rest position, with
   * everything under it. Returns what to save: the offset from its parent's rest position in the parent's radii.
   */
  dragEnd(): { id: string; x: number; y: number } | null {
    const i = this.dragging;
    this.dragging = -1;
    if (i < 0) return null;
    const l = this.layout;
    const stale = this.clock - this.dragLast > 0.08;
    const glide = this.animated && !stale ? 0.07 : 0;
    const dropX = this.px[i]! + this.dragVX * glide, dropY = this.py[i]! + this.dragVY * glide;
    shiftSubtree(this.model, l, i, dropX - l.x[i]!, dropY - l.y[i]!);
    if (glide) {
      this.vx[i] = this.dragVX * 0.5;
      this.vy[i] = this.dragVY * 0.5;
    }
    // Culling uses how far a subtree reaches from each ancestor: a node moved outside must stay visible.
    for (let a = i, far = l.reach[i]! * l.r[i]!; this.model.parent[a]! >= 0; ) {
      const p = this.model.parent[a]!;
      far += Math.hypot(l.ox[a]!, l.oy[a]!);
      if (far > l.reach[p]! * l.r[p]!) l.reach[p] = far / l.r[p]!;
      far = l.reach[p]! * l.r[p]!;
      a = p;
    }
    this.limits();
    this.wake();
    const p = this.model.parent[i]!;
    const unit = l.r[p < 0 ? i : p]!;
    return { id: this.model.id[i]!, x: l.ox[i]! / unit, y: l.oy[i]! / unit };
  }

  // ───────────────────────────────── the loop ─────────────────────────────────

  wake() {
    this.dirty = true;
  }

  /** Is there anything to do without new input (springs moving, a flight, fades, idle drift)? */
  get busy() {
    return this.dirty || this.moving || this.fading || !!this.fly || !!this.zoom || !!this.fling || this.dragging >= 0 || this.ambient > 0.004 || this.ambientGoal() > 0;
  }

  /** Only the idle drift is running: nothing a person started, so the view may draw less often. */
  get drifting() {
    return !this.dirty && !this.moving && !this.fading && !this.fly && !this.zoom && !this.fling && this.dragging < 0;
  }

  private ambientGoal() {
    if (!this.animated || this.settings.simplified || this.settings.intensity <= 0) return 0;
    return this.settings.intensity * (this.dragging >= 0 ? 0.08 : 1 - 0.9 * this.calm);
  }

  /** Advances to `now` (seconds). Returns true while another frame is needed. */
  tick(now: number) {
    const dt = this.last ? Math.min(0.05, Math.max(0, now - this.last)) : 1 / 60;
    this.last = now;
    this.clock += dt;
    this.time += dt * this.settings.speed;
    this.camera(dt);
    this.refresh();
    for (let left = dt; left > 1e-6; left -= STEP) this.step(Math.min(STEP, left));
    const goal = this.ambientGoal();
    this.ambient += (goal - this.ambient) * (1 - Math.exp(-dt * 3));
    // Switched off (by the person or the system): still at once, not eased out.
    if (Math.abs(goal - this.ambient) < 0.002 || !this.animated || this.settings.simplified) this.ambient = goal;
    this.dirty = false;
    return this.busy;
  }

  private camera(dt: number) {
    if (this.fly) {
      const f = this.fly;
      f.t += dt;
      const u = Math.min(1, f.t / f.dur);
      const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      this.k = f.k0 * Math.pow(f.k1 / f.k0, e);
      this.cx = f.tx - (f.sx * (1 - e)) / this.k;
      this.cy = f.ty - (f.sy * (1 - e)) / this.k;
      if (u >= 1) {
        this.k = f.k1;
        this.cx = f.tx;
        this.cy = f.ty;
        this.fly = null;
      }
    }
    if (this.zoom) {
      const z = this.zoom;
      const lk = Math.log(this.k) + (Math.log(z.k) - Math.log(this.k)) * (1 - Math.exp(-dt * 16));
      this.k = Math.abs(lk - Math.log(z.k)) < 0.002 ? z.k : Math.exp(lk);
      this.cx = z.wx - (z.sx - this.viewX) / this.k;
      this.cy = z.wy - (z.sy - this.viewY) / this.k;
      if (this.k === z.k) this.zoom = null;
    }
    if (this.fling) {
      const f = this.fling;
      this.cx -= (f.vx * dt) / this.k;
      this.cy -= (f.vy * dt) / this.k;
      const slow = Math.exp(-dt / 0.28);
      f.vx *= slow;
      f.vy *= slow;
      if (Math.hypot(f.vx, f.vy) < 12) this.fling = null;
    }
  }

  /** Decides which nodes are alive for this camera. Breadth first, so nearer levels win the budget. */
  private refresh() {
    const m = this.model, l = this.layout, k = this.k;
    const halfW = this.w / 2 / k, halfH = this.h / 2 / k;
    // The viewport in the world, around the real screen centre (not the inset one), with room to spare.
    const mx = this.wx(this.w / 2), my = this.wy(this.h / 2);
    const next: number[] = [];
    const queue = this.roots.slice();
    const stamp = (this.stamp = (this.stamp + 1) | 0);
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q]!;
      const was = this.on[i] === 1;
      const p = m.parent[i]!;
      if (p >= 0) {
        if (l.r[i]! * k < (was ? HIDE_PX : SHOW_PX)) continue;
        const margin = was ? 0.6 : 0.3;
        const reach = l.reach[i]! * l.r[i]!;
        // Near the viewport by its rest place, or (while it is being carried somewhere) by where it is now.
        const limX = halfW * (1 + margin) + reach, limY = halfH * (1 + margin) + reach;
        const near = Math.abs(l.x[i]! - mx) <= limX && Math.abs(l.y[i]! - my) <= limY;
        if (!near && !(was && Math.abs(this.px[i]! - mx) <= limX && Math.abs(this.py[i]! - my) <= limY)) continue;
        if (!was && next.length >= this.budget) continue;
      }
      if (!was) {
        // Born at its parent's place: it will bloom out by its spring. A root, or motion off: already in place.
        const from = p >= 0 && this.animated && this.on[p] ? p : -1;
        const settle = this.on[i] === 2;
        if (!settle) {
          this.px[i] = from >= 0 ? this.px[from]! : p >= 0 ? this.px[p]! + l.ox[i]! : l.x[i]!;
          this.py[i] = from >= 0 ? this.py[from]! : p >= 0 ? this.py[p]! + l.oy[i]! : l.y[i]!;
          this.vx[i] = this.vy[i] = 0;
          this.alpha[i] = this.animated ? 0 : 1;
        }
        this.on[i] = 1;
      }
      this.seen[i] = stamp;
      next.push(i);
      // Children can only be large enough if this node is: the largest child is about half of it.
      if (l.r[i]! * k * 0.62 >= HIDE_PX) for (let c = m.childStart[i]!; c < m.childStart[i + 1]!; c++) queue.push(m.childList[c]!);
    }
    this.alive = next.length;
    // Those that were alive and are no longer: fold back into the parent and fade.
    for (const i of this.active) {
      if (this.seen[i] === stamp) continue;
      if (this.on[i] === 1) this.on[i] = this.animated ? 2 : 0;
      if (this.on[i] === 2) next.push(i);
    }
    this.active = next;
  }

  private step(dt: number) {
    const m = this.model, l = this.layout;
    const spring = this.animated;
    const damp = Math.exp(-DAMPING * dt);
    let moving = false, fading = false;

    // Tension of the dragged chain on its ancestors.
    for (let a = this.dragging; a >= 0 && m.parent[a]! >= 0; a = m.parent[a]!) {
      const p = m.parent[a]!;
      this.fx[p]! += K_UP * (this.px[a]! - l.ox[a]! - this.px[p]!);
      this.fy[p]! += K_UP * (this.py[a]! - l.oy[a]! - this.py[p]!);
    }
    for (const e of m.links) {
      if (this.on[e.a] !== 1 || this.on[e.b] !== 1) continue;
      const dx = this.px[e.a]! + (l.x[e.b]! - l.x[e.a]!) - this.px[e.b]!;
      const dy = this.py[e.a]! + (l.y[e.b]! - l.y[e.a]!) - this.py[e.b]!;
      this.fx[e.b]! += K_LINK * dx;
      this.fy[e.b]! += K_LINK * dy;
      this.fx[e.a]! -= K_LINK * dx;
      this.fy[e.a]! -= K_LINK * dy;
    }

    const tiny = 0.02 / this.k; // a fiftieth of a pixel
    for (const i of this.active) {
      const state = this.on[i]!;
      const p = m.parent[i]!;
      if (state === 1 && this.alpha[i]! < 1) {
        this.alpha[i] = Math.min(1, this.alpha[i]! + dt / FADE_IN);
        fading = true;
      } else if (state === 2) {
        this.alpha[i] = this.alpha[i]! - dt / FADE_OUT;
        if (this.alpha[i]! <= 0) {
          this.alpha[i] = 0;
          this.on[i] = 0;
          this.fx[i] = this.fy[i] = 0;
          continue;
        }
        fading = true;
      }
      if (i === this.dragging) {
        this.fx[i] = this.fy[i] = 0;
        continue;
      }
      const tx = state === 2 && p >= 0 ? this.px[p]! : p < 0 ? l.x[i]! : this.px[p]! + l.ox[i]!;
      const ty = state === 2 && p >= 0 ? this.py[p]! : p < 0 ? l.y[i]! : this.py[p]! + l.oy[i]!;
      if (!spring) {
        this.px[i] = tx;
        this.py[i] = ty;
        this.vx[i] = this.vy[i] = this.fx[i] = this.fy[i] = 0;
        continue;
      }
      const ax = K_FOLLOW * (tx - this.px[i]!) + this.fx[i]!;
      const ay = K_FOLLOW * (ty - this.py[i]!) + this.fy[i]!;
      this.fx[i] = this.fy[i] = 0;
      const vx = (this.vx[i]! + ax * dt) * damp, vy = (this.vy[i]! + ay * dt) * damp;
      if (Math.abs(vx) * 0.1 < tiny && Math.abs(vy) * 0.1 < tiny && Math.abs(tx - this.px[i]!) < tiny && Math.abs(ty - this.py[i]!) < tiny && this.dragging < 0) {
        // Close enough and slow enough: exactly in place, asleep.
        this.px[i] = tx;
        this.py[i] = ty;
        this.vx[i] = this.vy[i] = 0;
        continue;
      }
      this.vx[i] = vx;
      this.vy[i] = vy;
      this.px[i]! += vx * dt;
      this.py[i]! += vy * dt;
      moving = true;
    }
    if (fading) {
      // Drop the nodes that finished leaving from the draw list.
      let w = 0;
      for (const i of this.active) if (this.on[i]) this.active[w++] = i;
      this.active.length = w;
    }
    this.moving = moving;
    this.fading = fading;
  }
}
