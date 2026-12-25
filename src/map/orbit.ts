import type { MapModel } from "./model";
import { spaceModel, colors, inks } from "./space-model";
import { cloudLayer, type Camera } from "./dust";
export const initial = {
  preset: 0,
  glow: 75,
  size: 4.2,
  lines: 48,
  dust: 80,
  speed: 12,
  labels: 1,
  spin: false,
  scheme: "system",
};
export type Options = typeof initial;
const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));
export function orbit(
  m: MapModel,
  field: HTMLCanvasElement,
  canvas: HTMLCanvasElement,
  opts: () => Options,
  select: (i: number) => void,
) {
  const ctx = canvas.getContext("2d")!,
    n = m.n;
  const { dust, poses, groups, brainColor } = spaceModel(
    m,
    innerWidth < 700 ? 34000 : 60000,
  );
  let gpu: ReturnType<typeof cloudLayer> = null;
  try {
    gpu = cloudLayer(field, dust);
  } catch {
    gpu = null;
  }
  const sx = new Float32Array(n),
    sy = new Float32Array(n),
    sz = new Float32Array(n);
  let width = 1,
    height = 1,
    dpr = 1,
    frame = 0,
    last = 0,
    yaw = 0,
    pitch = 0,
    vx = 0,
    vy = 0,
    zoom = 1,
    target = 1,
    tx = 0,
    ty = 0,
    dx = 0,
    dy = 0;
  let selected = -1,
    hover = -1,
    tracking = false,
    previous = opts().preset;
  let brain = +(previous === 1),
    net = +(previous === 2),
    moving = false,
    dirty = true;
  const reduced = () =>
    document.documentElement.dataset.lowMotion === "true" ||
    matchMedia("(prefers-reduced-motion: reduce)").matches;
  const pointers = new Map<number, { x: number; y: number }>();
  const resize = new ResizeObserver(() => {
    const box = canvas.getBoundingClientRect();
    width = box.width;
    height = box.height;
    dpr = Math.min(devicePixelRatio || 1, 2);
    for (const el of [canvas, field]) {
      el.width = Math.round(width * dpr);
      el.height = Math.round(height * dpr);
    }
    invalidate();
  });
  function invalidate() {
    dirty = true;
    if (!frame) frame = requestAnimationFrame(draw);
  }
  resize.observe(canvas);
  const theme = new MutationObserver(invalidate);
  theme.observe(document.documentElement, { attributes: true });
  const restored = () => {
    gpu?.dispose();
    gpu = cloudLayer(field, dust);
    invalidate();
  };
  field.addEventListener("webglcontextlost", lost);
  field.addEventListener("webglcontextrestored", restored);
  function lost(e: Event) {
    e.preventDefault();
    gpu = null;
    invalidate();
  }
  const halos = new Map<string, HTMLCanvasElement>();
  function halo(color: string) {
    let el = halos.get(color);
    if (el) return el;
    el = document.createElement("canvas");
    el.width = el.height = 128;
    const c = el.getContext("2d")!,
      g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (const [a, opacity] of [
      [0, "ff"],
      [0.11, "bd"],
      [0.29, "58"],
      [0.62, "17"],
      [1, "00"],
    ] as const)
      g.addColorStop(a, color + opacity);
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
    halos.set(color, el);
    return el;
  }
  const order = Array.from({ length: n }, (_, i) => i).sort(
    (a, b) => m.below[b]! - m.below[a]!,
  );
  const parent = m.parent.slice();
  for (let i = 1; i < n; i++)
    while (parent[i]! >= 0 && m.kind[parent[i]!] === "group")
      parent[i] = parent[parent[i]!]!;
  const links = m.links.filter((l) => !l.rollup);
  const nearby = new Set<number>();
  // Use a screen-space grid for dense maps. Search still indexes the full model.
  const visible = new Uint8Array(n),
    slots = new Set<number>();
  function focus(i: number) {
    selected = i;
    select(i);
    tracking = i >= 0;
    vx = vy = 0;
    target = i < 0 ? 1 : Math.max(zoom, 1.58);
    if (i < 0) tx = ty = 0;
    nearby.clear();
    if (i >= 0) {
      nearby.add(i);
      nearby.add(parent[i]!);
      for (let k = 0; k < n; k++) if (parent[k] === i) nearby.add(k);
      for (const l of links)
        if (l.a === i || l.b === i) nearby.add(l.a === i ? l.b : l.a);
    }
    invalidate();
  }
  function reset() {
    focus(-1);
    yaw = pitch = 0;
    hover = -1;
  }
  function draw(now: number) {
    frame = 0;
    if (!width || !height || document.hidden) return;
    const o = opts(),
      slow = reduced(),
      dt = Math.min(0.04, (now - last) / 1000 || 0.016);
    last = now;
    dirty = false;
    if (previous !== o.preset) {
      previous = o.preset;
      vx = vy = 0;
    }
    const mix = slow ? 1 : 1 - Math.exp(-dt * 5);
    brain += (+(o.preset === 1) - brain) * mix;
    net += (+(o.preset === 2) - net) * mix;
    if (!pointers.size) {
      yaw += vx * dt;
      pitch += vy * dt;
      vx *= Math.exp(-dt * 4.9);
      vy *= Math.exp(-dt * 4.9);
      if (o.spin && !slow && !tracking) {
        yaw += dt * o.speed * 0.01;
      }
    }
    pitch = clamp(pitch, -1.51, 1.51);
    zoom += (target - zoom) * (slow ? 1 : 1 - Math.exp(-dt * 12));
    const ca = Math.cos(yaw),
      sa = Math.sin(yaw),
      cb = Math.cos(pitch),
      sb = Math.sin(pitch);
    const w = width,
      h = height,
      r = Math.max(30, Math.min(w * 0.433, (h - 132) * 0.51)) * zoom;
    const dark =
      o.scheme === "system"
        ? document.documentElement.dataset.theme === "dark"
        : o.scheme === "dark";
    const palette = dark ? colors : inks;
    const t = slow ? 0 : now * 0.001,
      dt2 = slow ? 1 : 1 - Math.exp(-dt * 10);
    const amounts = [1 - brain - net, brain, net];
    function pos(j: number) {
      return (
        poses[0][j]! * amounts[0]! + poses[1][j]! * brain + poses[2][j]! * net
      );
    }
    for (let i = 0; i < n; i++) {
      const x = pos(i * 3),
        y = pos(i * 3 + 1),
        z = pos(i * 3 + 2),
        a = x * ca + z * sa,
        b = z * ca - x * sa,
        c = y * cb - b * sb,
        d = y * sb + b * cb;
      const f = (r * 3.8) / (3.8 - d);
      sx[i] = a * f;
      sy[i] = c * f;
      sz[i] = d;
    }
    if (tracking && selected >= 0) {
      tx = -sx[selected]!;
      ty = -sy[selected]! - (w < 650 ? 46 : 6);
    }
    dx += (tx - dx) * dt2;
    dy += (ty - dy) * dt2;
    const cx = w / 2 + dx,
      cy = h / 2 + dy;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const cam: Camera = {
      w,
      h,
      dpr,
      cx,
      cy,
      r,
      ca,
      sa,
      cb,
      sb,
      brain,
      amount: (1 - net) * o.dust * 0.0125,
      dark,
      time: t,
    };
    if (gpu) gpu.draw(cam);
    else if (cam.amount > 0) {
      ctx.globalAlpha = cam.amount * (dark ? 0.64 : 0.49);
      for (let j = 0; j < dust.length; j += w < 620 ? 18 : 27) {
        const x = dust[j]! * (1 - brain) + dust[j + 3]! * brain,
          y = dust[j + 1]! * (1 - brain) + dust[j + 4]! * brain,
          z = dust[j + 2]! * (1 - brain) + dust[j + 5]! * brain;
        const b = z * ca - x * sa,
          f = (r * 3.8) / (3.8 - y * sb - b * cb),
          s = (dark ? 0.74 : 0.55) + dust[j + 8]!;
        ctx.fillStyle = palette[dust[j + (brain > 0.5 ? 7 : 6)]!]!;
        ctx.fillRect(
          cx + (x * ca + z * sa) * f,
          cy + (y * cb - b * sb) * f,
          s,
          s,
        );
      }
    }
    for (let i = 0; i < n; i++) {
      sx[i] = sx[i]! + cx;
      sy[i] = sy[i]! + cy;
    }
    const color = (i: number) =>
      palette[brain > 0.5 ? brainColor[i]! : groups[i]! % 8]!;
    const rad = o.size * Math.min(1.45, Math.pow(zoom, 0.24));
    visible.fill(0);
    slots.clear();
    const budget = w < 700 ? 520 : 1450;
    const cell = Math.max(rad * 2.5, Math.sqrt((w * h) / budget));
    const stride = Math.ceil((w + 160) / cell) + 1;
    function include(i: number) {
      if (i < 0 || visible[i] || m.kind[i] === "group") return;
      const x = sx[i]! + 80,
        y = sy[i]! + 80;
      if (i !== selected && (x < 0 || x > w + 160 || y < 0 || y > h + 160))
        return;
      if (n > budget) {
        const id = Math.floor(y / cell) * stride + Math.floor(x / cell);
        if (slots.has(id)) return;
        slots.add(id);
      }
      visible[i] = 1;
    }
    include(selected);
    nearby.forEach(include);
    for (const i of order) include(i);
    function edge(i: number, j: number) {
      if (!visible[i] || !visible[j]) return;
      const lit = selected === i || selected === j;
      if (selected >= 0 && !lit && !nearby.has(i)) return;
      const x = sx[i]!,
        y = sy[i]!,
        x2 = sx[j]!,
        y2 = sy[j]!;
      ctx.globalAlpha = lit
        ? 0.87
        : o.lines * 0.01 * (n > 900 ? 0.205 : dark ? 0.55 : 0.39);
      ctx.strokeStyle = lit ? (dark ? "#efe7ff" : "#632ad1") : color(i);
      ctx.lineWidth = lit ? 1.55 : 0.78;
      ctx.beginPath();
      ctx.moveTo(x, y);
      const curve = (0.09 + brain * 0.11) * (i % 2 ? 1 : -1);
      ctx.quadraticCurveTo(
        (x + x2) / 2 + (y2 - y) * curve,
        (y + y2) / 2 + (x - x2) * curve,
        x2,
        y2,
      );
      ctx.stroke();
    }
    if (o.lines > 0) {
      for (let i = 1; i < n; i++)
        if (parent[i]! >= 0 && m.kind[i] !== "group") edge(i, parent[i]!);
      for (const l of links) edge(l.a, l.b);
    }
    const glow = o.glow / 100;
    ctx.globalCompositeOperation = dark ? "lighter" : "source-over";
    if (glow > 0)
      for (let i = 0; i < n; i++) {
        if (!visible[i]) continue;
        if (sx[i]! < -80 || sx[i]! > w + 80 || sy[i]! < -80 || sy[i]! > h + 80)
          continue;
        const dim = selected >= 0 && !nearby.has(i),
          v = i === hover || i === selected;
        const radius = rad * (v ? 11 : 4 + glow * 3) * (m.count[i] ? 1.29 : 1);
        ctx.globalAlpha = Math.min(
          1,
          glow *
            (dark ? 1 : 0.58) *
            (dim ? 0.15 : 1) *
            (v ? 1.3 : 0.83 + sz[i]! * 0.27),
        );
        ctx.drawImage(
          halo(color(i)),
          sx[i]! - radius,
          sy[i]! - radius,
          radius * 2,
          radius * 2,
        );
      }
    ctx.globalCompositeOperation = "source-over";
    for (let i = 0; i < n; i++) {
      if (!visible[i]) continue;
      const x = sx[i]!,
        y = sy[i]!,
        v = i === hover || i === selected;
      const radius =
        rad * (v ? 1.32 : i === 0 ? 1.23 : 1) * (0.99 + 0.1 * sz[i]!);
      ctx.globalAlpha =
        selected >= 0 && !nearby.has(i) && !v
          ? 0.3
          : clamp(0.86 + sz[i]! * 0.26, 0.56, 1);
      ctx.fillStyle = color(i);
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(x, y, radius * (dark ? 0.71 : 0.38), 0, Math.PI * 2);
      ctx.fill();
      if (v) {
        ctx.beginPath();
        ctx.arc(x, y, radius + 5, 0, Math.PI * 2);
        ctx.strokeStyle = dark ? "white" : color(i);
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    const taken: number[][] = [];
    ctx.font = '650 11px "Manrope Variable", sans-serif';
    ctx.textBaseline = "middle";
    const limit =
      o.labels === 2
        ? Math.min(45, Math.ceil((w * h) / 19000) * Math.ceil(zoom))
        : Math.round((w < 660 ? 4 : 8) * Math.min(zoom, 2));
    const ids = new Set(
      o.labels
        ? [hover, selected, ...order.slice(0, Math.min(n, limit * 12))]
        : [],
    );
    for (const i of ids) {
      if (i < 0 || !visible[i]) continue;
      if (taken.length >= limit && i !== hover && i !== selected) break;
      if (selected >= 0 && !nearby.has(i) && i !== hover) continue;
      const label =
        m.label[i]!.length > 21 ? m.label[i]!.slice(0, 19) + "…" : m.label[i]!;
      const ww = ctx.measureText(label).width + 22,
        x = clamp(sx[i]! - ww / 2, 6, w - ww - 6),
        y = sy[i]! - rad - 30;
      if (sx[i]! < 0 || sx[i]! > w || y < 65 || y > h - 95) continue;
      if (w < 711 && x + ww > w - 57 && (y < 151 || y + 21 > h - 260)) continue;
      if (
        taken.some(
          ([a, b, c]) =>
            x < a! + c! + 8 && x + ww > a! - 8 && Math.abs(y - b!) < 28,
        )
      )
        continue;
      taken.push([x, y, ww]);
      ctx.fillStyle = dark ? "#100e21cb" : "#ffffffd9";
      ctx.beginPath();
      ctx.roundRect(x, y, ww, 21, 10);
      ctx.fill();
      ctx.fillStyle = color(i);
      ctx.beginPath();
      ctx.arc(x + 8, y + 10.5, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = dark ? "#fafaff" : "#241c40";
      ctx.fillText(label, x + 14, y + 10.5);
    }
    if (
      dirty ||
      Math.abs(target - zoom) > 0.001 ||
      Math.abs(tx - dx) + Math.abs(ty - dy) > 0.1 ||
      Math.abs(brain - +(o.preset === 1)) + Math.abs(net - +(o.preset === 2)) >
        0.0005 ||
      (!slow && ((o.spin && !tracking) || Math.abs(vx) + Math.abs(vy) > 0.004))
    )
      invalidate();
  }
  function hit(x: number, y: number) {
    let best = -1,
      d = matchMedia("(pointer:coarse)").matches ? 22 : 13;
    for (let i = 0; i < n; i++) {
      if (!visible[i]) continue;
      const dd = Math.hypot(x - sx[i]!, y - sy[i]!);
      if (dd < d) {
        d = dd;
        best = i;
      }
    }
    return best;
  }
  const point = (e: PointerEvent) => {
    const b = canvas.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };
  let start = { x: 0, y: 0 },
    lastTime = 0;
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    start = point(e);
    pointers.set(e.pointerId, start);
    moving = pointers.size > 1;
    vx = vy = 0;
    lastTime = e.timeStamp;
    hover = -1;
    invalidate();
  };
  canvas.onpointermove = (e) => {
    const p = point(e),
      old = pointers.get(e.pointerId);
    if (!old) {
      if (e.pointerType === "mouse") {
        const i = hit(p.x, p.y);
        canvas.style.cursor = i >= 0 ? "pointer" : "grab";
        if (hover !== i) {
          hover = i;
          invalidate();
        }
      }
      return;
    }
    const x = p.x - old.x,
      y = p.y - old.y;
    moving ||= Math.hypot(p.x - start.x, p.y - start.y) > 4;
    if (!moving) return;
    tracking = false;
    if (pointers.size >= 2) {
      const other = [...pointers.entries()].find(
        ([id]) => id !== e.pointerId,
      )![1];
      const dist = (q: typeof p) => Math.hypot(q.x - other.x, q.y - other.y);
      target = clamp((target * dist(p)) / Math.max(1, dist(old)), 0.33, 9);
      tx += x / 2;
      ty += y / 2;
    } else if (e.shiftKey || e.buttons === 2) {
      tx += x;
      ty += y;
    } else {
      const factor = 3.5 / Math.max(340, Math.min(width, height)),
        dt = clamp((e.timeStamp - lastTime) / 1000, 0.008, 0.06);
      yaw += x * factor;
      pitch = clamp(pitch - y * factor, -1.51, 1.51);
      vx = clamp(vx * 0.6 + ((x * factor) / dt) * 0.4, -3.9, 3.9);
      vy = clamp(vy * 0.6 - ((y * factor) / dt) * 0.4, -3.9, 3.9);
    }
    pointers.set(e.pointerId, p);
    lastTime = e.timeStamp;
    invalidate();
  };
  canvas.onpointerup = canvas.onpointercancel = (e) => {
    if (e.type === "pointerup" && !moving && pointers.size === 1) {
      const p = point(e);
      focus(hit(p.x, p.y));
    }
    pointers.delete(e.pointerId);
    if (reduced() || e.timeStamp - lastTime > 90) vx = vy = 0;
    invalidate();
  };
  canvas.onpointerleave = () => {
    hover = -1;
    invalidate();
  };
  canvas.oncontextmenu = (e) => e.preventDefault();
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const b = canvas.getBoundingClientRect(),
      k = clamp(
        target * Math.exp(-e.deltaY * (e.deltaMode ? 0.04 : 0.0016)),
        0.33,
        9,
      );
    if (!tracking) {
      tx += (e.clientX - b.left - width / 2 - tx) * (1 - k / target);
      ty += (e.clientY - b.top - height / 2 - ty) * (1 - k / target);
    }
    target = k;
    invalidate();
  };
  canvas.addEventListener("wheel", wheel, { passive: false });
  document.addEventListener("visibilitychange", invalidate);
  return {
    focus,
    reset,
    invalidate,
    rotate: (x: number, y: number) => {
      yaw += x;
      pitch += y;
      invalidate();
    },
    zoom: (f: number) => {
      target = clamp(target * f, 0.33, 9);
      invalidate();
    },
    dispose() {
      cancelAnimationFrame(frame);
      resize.disconnect();
      theme.disconnect();
      gpu?.dispose();
      document.removeEventListener("visibilitychange", invalidate);
      canvas.removeEventListener("wheel", wheel);
      field.removeEventListener("webglcontextlost", lost);
      field.removeEventListener("webglcontextrestored", restored);
      canvas.onpointerdown =
        canvas.onpointermove =
        canvas.onpointerleave =
        canvas.onpointerup =
        canvas.onpointercancel =
        canvas.oncontextmenu =
          null;
    },
  };
}
