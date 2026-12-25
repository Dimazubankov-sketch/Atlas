import type { MapColor } from "@atlas/shared";
import type { MapEngine } from "./engine";
import { EDGES, KINDS, PALETTE, STATES } from "./style";

/**
 * Draws what the engine holds on a 2D canvas. One pass per frame: relations, balls, then names and badges.
 * Costs are bounded by the engine's budget of alive nodes; within it: balls are cached sprites (one per colour),
 * tiny nodes are plain dots, lines are batched into a few paths, names are limited in number and never overlap.
 */
const SPRITE = 192; // sprite side; the ball in it has radius SPRITE_R around (SPRITE / 2, SPRITE_CY)
const SPRITE_R = 76;
const SPRITE_CY = 90;
const FONT = '"Manrope Variable", system-ui, -apple-system, "Segoe UI", sans-serif';
const INK = "#1C1530";
const LINE = "117, 36, 245";

export interface FrameStats {
  nodes: number;
  labels: number;
  edges: number;
}

export class MapRenderer {
  private sprites = new Map<MapColor, HTMLCanvasElement>();
  private icons = new Map<string, Path2D>();
  private widths = new Map<string, { text: string; w: number }>();
  /** Screen position of every drawn node this frame (with the idle drift), by node index. */
  private sx: Float32Array;
  private sy: Float32Array;
  private rs: Float32Array;
  private boxes: number[] = [];

  constructor(private readonly e: MapEngine) {
    this.sx = new Float32Array(e.model.n);
    this.sy = new Float32Array(e.model.n);
    this.rs = new Float32Array(e.model.n);
  }

  private sprite(c: MapColor) {
    let s = this.sprites.get(c);
    if (s) return s;
    s = document.createElement("canvas");
    s.width = s.height = SPRITE;
    const g = s.getContext("2d")!;
    const [light, base, deep] = PALETTE[c];
    const cx = SPRITE / 2;
    // A soft, short shadow under the ball: depth without weight.
    g.save();
    g.shadowColor = `${deep}55`;
    g.shadowBlur = 14;
    g.shadowOffsetY = 7;
    g.fillStyle = base;
    g.beginPath();
    g.arc(cx, SPRITE_CY, SPRITE_R - 3, 0, Math.PI * 2);
    g.fill();
    g.restore();
    const body = g.createRadialGradient(cx - SPRITE_R * 0.38, SPRITE_CY - SPRITE_R * 0.42, SPRITE_R * 0.08, cx, SPRITE_CY, SPRITE_R);
    body.addColorStop(0, light);
    body.addColorStop(0.62, base);
    body.addColorStop(1, deep);
    g.fillStyle = body;
    g.beginPath();
    g.arc(cx, SPRITE_CY, SPRITE_R, 0, Math.PI * 2);
    g.fill();
    // The highlight.
    const shine = g.createRadialGradient(cx - SPRITE_R * 0.34, SPRITE_CY - SPRITE_R * 0.46, 0, cx - SPRITE_R * 0.34, SPRITE_CY - SPRITE_R * 0.46, SPRITE_R * 0.62);
    shine.addColorStop(0, "rgba(255,255,255,0.42)");
    shine.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = shine;
    g.beginPath();
    g.arc(cx, SPRITE_CY, SPRITE_R, 0, Math.PI * 2);
    g.fill();
    this.sprites.set(c, s);
    return s;
  }

  private icon(d: string) {
    let p = this.icons.get(d);
    if (!p) this.icons.set(d, (p = new Path2D(d)));
    return p;
  }

  /** The name as it fits under a node: the middle is cut out of a long one. */
  private fit(ctx: CanvasRenderingContext2D, label: string, max: number) {
    const key = `${max}|${label}`;
    let hit = this.widths.get(key);
    if (hit) return hit;
    let text = label;
    let w = ctx.measureText(text).width;
    if (w > max && label.length > 8) {
      let keep = label.length - 2;
      while (keep > 6 && w > max) {
        keep -= 2;
        const head = Math.ceil(keep * 0.6);
        text = `${label.slice(0, head)}…${label.slice(label.length - (keep - head))}`;
        w = ctx.measureText(text).width;
      }
    }
    if (this.widths.size > 4000) this.widths.clear();
    this.widths.set(key, (hit = { text, w }));
    return hit;
  }

  draw(ctx: CanvasRenderingContext2D, dpr: number): FrameStats {
    const e = this.e, m = e.model;
    const flat = e.settings.simplified;
    const phone = e.budget < 1000;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, e.w, e.h);

    // Positions on screen, with the idle drift (a slow, small sway; larger nodes sway more).
    const drift = e.ambient * 3.4;
    const t = e.time;
    const list = e.active;
    for (const i of list) {
      const rs = e.screenRadius(i);
      let x = e.sx(e.px[i]!), y = e.sy(e.py[i]!);
      if (drift > 0.01 && i !== e.dragging && rs > 3) {
        const ph = ((i * 2654435761) >>> 0) / 683565275.6;
        const amp = drift * Math.min(1, 0.3 + rs / 40);
        x += Math.sin(t * 0.52 + ph) * amp;
        y += Math.cos(t * 0.41 + ph * 1.7) * amp;
      }
      this.sx[i] = x;
      this.sy[i] = y;
      this.rs[i] = rs;
    }

    const sel = e.selected;
    const dim = sel >= 0 && e.on[sel] === 1;
    const lit = (i: number) => !dim || i === sel || e.related.has(i);
    const pad = 80;
    const seen = (i: number) => this.sx[i]! > -pad - this.rs[i]! && this.sx[i]! < e.w + pad + this.rs[i]! && this.sy[i]! > -pad - this.rs[i]! && this.sy[i]! < e.h + pad + this.rs[i]!;

    // ── containment lines: three widths, batched; faded or highlighted ones on their own ──
    let edges = 0;
    const paths: [Path2D, Path2D, Path2D] = [new Path2D(), new Path2D(), new Path2D()];
    const special: number[] = [];
    for (const i of list) {
      const p = m.parent[i]!;
      if (p < 0 || !e.on[p]) continue;
      if (!seen(i) && !seen(p)) continue;
      edges++;
      if (e.alpha[i]! < 1 || e.alpha[p]! < 1 || (dim && (i === sel || p === sel))) {
        special.push(i);
        continue;
      }
      const path = paths[this.rs[i]! < 6 ? 0 : this.rs[i]! < 18 ? 1 : 2];
      path.moveTo(this.sx[p]!, this.sy[p]!);
      path.lineTo(this.sx[i]!, this.sy[i]!);
    }
    ctx.lineCap = "round";
    const base = dim ? 0.1 : 0.2;
    [0.8, 1.1, 1.6].forEach((w, j) => {
      ctx.lineWidth = w;
      ctx.strokeStyle = `rgba(${LINE}, ${base + j * 0.03})`;
      ctx.stroke(paths[j]!);
    });
    for (const i of special) {
      const p = m.parent[i]!;
      const hot = dim && (i === sel || p === sel);
      ctx.lineWidth = hot ? 1.8 : 1;
      ctx.strokeStyle = `rgba(${LINE}, ${(hot ? 0.75 : base) * Math.min(e.alpha[i]!, e.alpha[p]!)})`;
      ctx.beginPath();
      ctx.moveTo(this.sx[p]!, this.sy[p]!);
      ctx.lineTo(this.sx[i]!, this.sy[i]!);
      ctx.stroke();
    }
    // ── other relations (depends on, calls, uses…): dashed, in their own colours ──
    // The more places in the code show a relation, the heavier its line; a conclusion of the analysis is paler
    // and dotted. The sum between two components is drawn only while their parts are folded.
    // A relation between parts is drawn once both parts are large enough to be told apart; until then the sum
    // between their components stands for them. So an overview shows a few heavy lines, not a web of thin ones.
    const READABLE = 7;
    const partsShown = (i: number) => {
      const c = m.childStart[i]!;
      // No parts: nothing to wait for.
      return c >= m.childStart[i + 1]! || (e.on[m.childList[c]!] === 1 && this.rs[m.childList[c]!]! >= READABLE);
    };
    for (const l of m.links) {
      if (e.on[l.a] !== 1 || e.on[l.b] !== 1 || (!seen(l.a) && !seen(l.b))) continue;
      const hot = dim && (l.a === sel || l.b === sel);
      if (!hot && (l.rollup ? partsShown(l.a) && partsShown(l.b) : this.rs[l.a]! < READABLE || this.rs[l.b]! < READABLE)) continue;
      edges++;
      const style = EDGES[l.kind];
      const strength = Math.min(1, Math.log1p(l.w) / Math.log1p(40));
      ctx.setLineDash(l.inferred ? [1.5, 5] : style.dash);
      ctx.lineWidth = (hot ? 1.6 : 1) + 1.4 * strength;
      ctx.globalAlpha = (hot ? 0.95 : dim ? 0.12 : (0.28 + 0.4 * strength) * (l.inferred ? 0.75 : 1)) * Math.min(e.alpha[l.a]!, e.alpha[l.b]!);
      ctx.strokeStyle = style.color;
      const ax = this.sx[l.a]!, ay = this.sy[l.a]!, bx = this.sx[l.b]!, by = this.sy[l.b]!;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      if (hot) {
        // Which way it goes: an arrowhead where the line meets the node it leads to.
        const d = Math.hypot(bx - ax, by - ay);
        if (d > this.rs[l.b]! + 14) {
          const ux = (bx - ax) / d, uy = (by - ay) / d;
          const tx = bx - ux * (this.rs[l.b]! + 3), ty = by - uy * (this.rs[l.b]! + 3);
          ctx.setLineDash([]);
          ctx.fillStyle = style.color;
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(tx - ux * 9 - uy * 4.5, ty - uy * 9 + ux * 4.5);
          ctx.lineTo(tx - ux * 9 + uy * 4.5, ty - uy * 9 - ux * 4.5);
          ctx.closePath();
          ctx.fill();
        }
      }
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    // ── balls ──
    let nodes = 0;
    const labels: number[] = [];
    for (const i of list) {
      const rs = this.rs[i]!;
      if (rs < 1 || !seen(i)) continue;
      nodes++;
      const x = this.sx[i]!, y = this.sy[i]!;
      const kind = KINDS[m.kind[i]!];
      const color = e.color[i] ?? kind.color;
      const a = e.alpha[i]! * (lit(i) ? 1 : 0.3);
      // A node grows out of nothing as it appears (and back as it leaves).
      const grow = rs * (0.55 + 0.45 * e.alpha[i]!);
      ctx.globalAlpha = a;
      if (flat || grow < 6.5) {
        ctx.fillStyle = PALETTE[color][1];
        ctx.beginPath();
        ctx.arc(x, y, grow, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const side = (grow * SPRITE) / SPRITE_R;
        ctx.drawImage(this.sprite(color), x - side / 2, y - (grow * SPRITE_CY) / SPRITE_R, side, side);
      }
      if (grow >= 10.5) {
        const s = (grow * 1.02) / 24;
        ctx.save();
        ctx.translate(x - 12 * s, y - 12 * s);
        ctx.scale(s, s);
        ctx.lineWidth = Math.max(1.5, Math.min(2.1, 1.2 / s + 0.9));
        ctx.lineJoin = "round";
        ctx.strokeStyle = "rgba(255,255,255,0.96)";
        ctx.stroke(this.icon(kind.icon));
        ctx.restore();
      }
      if (i === sel || i === e.hover) {
        ctx.globalAlpha = e.alpha[i]! * (i === sel ? 1 : 0.55);
        ctx.lineWidth = i === sel ? 2.5 : 2;
        ctx.strokeStyle = "#7524F5";
        ctx.beginPath();
        ctx.arc(x, y, grow + 4.5, 0, Math.PI * 2);
        ctx.stroke();
        if (i === sel) {
          ctx.lineWidth = 6;
          ctx.strokeStyle = "rgba(185, 133, 248, 0.28)";
          ctx.beginPath();
          ctx.arc(x, y, grow + 9, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      // What a folder holds, while its contents are folded into it.
      const first = m.childStart[i]!;
      if (grow >= 13 && first < m.childStart[i + 1]! && e.on[m.childList[first]!] !== 1 && m.kind[i] !== "group") this.badge(ctx, x + grow * 0.72, y - grow * 0.72, m.count[i]!, a);
      const state = m.meta[i]?.state;
      const mark = state ? STATES[state] : null;
      if (mark && grow >= 9) {
        const d = Math.max(3.5, Math.min(7, grow * 0.2));
        ctx.globalAlpha = a;
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc(x + grow * 0.7, y + grow * 0.7, d + 1.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = mark.color;
        ctx.beginPath();
        ctx.arc(x + grow * 0.7, y + grow * 0.7, d, 0, Math.PI * 2);
        ctx.fill();
      }
      const pref = e.labelPref[i]!;
      if (pref !== 1 && e.alpha[i]! > 0.5 && (pref === 2 || i === sel || (e.settings.labels && rs >= (flat ? 13 : 8.5)))) labels.push(i);
    }
    ctx.globalAlpha = 1;

    // ── names: the selected and the largest first, as many as fit without overlapping ──
    labels.sort((a, b) => (b === sel ? 1e6 : this.rs[b]!) - (a === sel ? 1e6 : this.rs[a]!));
    const limit = flat ? 40 : phone ? 70 : 150;
    this.boxes.length = 0;
    let drawn = 0;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.lineJoin = "round";
    for (const i of labels) {
      if (drawn >= limit) break;
      const rs = this.rs[i]!;
      const big = rs >= 26;
      const size = big ? 13.5 : rs >= 14 ? 12.5 : 11.5;
      ctx.font = `${big ? 700 : 600} ${size}px ${FONT}`;
      const { text, w } = this.fit(ctx, m.label[i]!, big ? 190 : 132);
      const x = this.sx[i]!, y = this.sy[i]! + rs + (i === sel ? 13 : 5);
      const x0 = x - w / 2 - 3, x1 = x + w / 2 + 3, y1 = y + size + 3;
      let free = true;
      for (let b = 0; b < this.boxes.length; b += 4) {
        if (x0 < this.boxes[b + 2]! && x1 > this.boxes[b]! && y < this.boxes[b + 3]! && y1 > this.boxes[b + 1]!) {
          free = false;
          break;
        }
      }
      if (!free && i !== sel) continue;
      this.boxes.push(x0, y, x1, y1);
      ctx.globalAlpha = e.alpha[i]! * (lit(i) ? 1 : 0.35);
      // A white edge keeps a name readable over lines.
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = "rgba(255,255,255,0.92)";
      ctx.strokeText(text, x, y);
      ctx.fillStyle = INK;
      ctx.fillText(text, x, y);
      drawn++;
    }
    ctx.globalAlpha = 1;
    return { nodes, labels: drawn, edges };
  }

  private badge(ctx: CanvasRenderingContext2D, x: number, y: number, count: number, alpha: number) {
    const text = count >= 10_000 ? `${Math.round(count / 1000)}k` : count >= 1000 ? `${(count / 1000).toFixed(1).replace(".", ",")}k` : String(count);
    ctx.font = `700 10.5px ${FONT}`;
    const w = Math.max(18, ctx.measureText(text).width + 10);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = "rgba(117, 36, 245, 0.28)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - 9, w, 18, 9);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#5F14D9";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x, y + 0.5);
  }
}
