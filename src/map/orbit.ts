import type { MapModel } from "./model";
import { spaceModel, colors, inks } from "./space-model";
import { cloudLayer, type Camera } from "./dust";
import { PALETTE } from "./style";
import { unproject, spring, stretched } from "./motion";
import type { Point } from "./space-model";
import type { MapEngine } from "./engine";
import type { MapViewDto, MapViewPatch } from "@atlas/shared";
export const initial = {
  flat2d: false,
  followers: 3,
  preset: 2,
  twist: true,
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
  engine: MapEngine,
  view: MapViewDto,
  save: (patch: MapViewPatch) => void,
  select: (i: number) => void,
  scene?: import("../../shared/studio").Scene,
  playing = () => true,
) {
  const ctx = canvas.getContext("2d")!,
    n = m.n;
  const { dust, poses, groups, brainColor } = spaceModel(
    m,
    innerWidth < 700 ? 34000 : 60000,
  );
  let cloudVisible = false;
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
  let clock = 0;
  const tracks =
    scene?.tracks.map((t) => ({
      ...t,
      indices: t.ids
        .map((id) => m.index.get(id))
        .filter((i): i is number => i !== undefined),
    })) ?? [];
  const keys = ["galaxy", "brain", "network", "dna"] as const;
  const offsets = keys.map((k) => {
    const data = new Float32Array(n * 3);
    m.id.forEach((id, i) => {
      const v = view.nodes[id]?.[k];
      if (v) data.set(v, i * 3);
    });
    return data;
  });
  const pivot = new Float32Array(3),
    xyz = new Float32Array(n * 3);
  let phase = 0,
    dna = +(previous === 3),
    blend = 1,
    scale = 1,
    drag = -1,
    timer = 0,
    dragMode = 0;
  let saved: Point = [0, 0, 0],
    delta: Point = [0, 0, 0],
    link: Point = [0, 0, 0];
  const springs = new Map<
    number,
    { time: number; start: Point; diff: Point; mode: number }
  >();
  function restore(i: number) {
    const k = opts().preset;
    springs.delete(i);
    offsets[k]!.fill(0, i * 3, i * 3 + 3);
    save({ nodes: { [m.id[i]!]: { [keys[k]!]: null } } });
    invalidate();
  }
  function restoreAll() {
    springs.clear();
    offsets.forEach((a) => a.fill(0));
    save({ resetPositions: true });
  }
  const followers = new Map<number, Point>();
  function release(cancel = false) {
    clearTimeout(timer);
    if (drag < 0) return;
    const i = drag,
      arr = offsets[dragMode]!;
    if (
      cancel ||
      [...followers.keys()].some(
        (j) => Math.hypot(...arr.slice(3 * j, 3 * j + 3)) > 1,
      ) ||
      (m.kind[i] !== "doc" && stretched(delta, link)) ||
      Math.hypot(...arr.slice(i * 3, i * 3 + 3)) >
        (m.kind[i] === "doc" ? 1 : 0.64)
    ) {
      for (const [j, start] of followers) {
        if (reduced() || cancel) arr.set(start, j * 3);
        else
          springs.set(j, {
            time: performance.now(),
            start,
            diff: delta,
            mode: dragMode,
          });
      }
      if (reduced() || cancel) arr.set(saved, i * 3);
      else
        springs.set(i, {
          time: performance.now(),
          start: saved,
          diff: delta,
          mode: dragMode,
        });
    } else
      save({
        nodes: Object.fromEntries(
          [i, ...followers.keys()].map((j) => [
            m.id[j]!,
            { [keys[dragMode]!]: Array.from(arr.slice(3 * j, 3 * j + 3)) },
          ]),
        ),
      });
    followers.clear();
    if (i === selected) blend = 0;
    drag = -1;
    hover = -1;
    canvas.style.cursor = "grab";
    invalidate();
  }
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
  let pinned = order.filter((i) => engine.labelPref[i] === 2);
  const links = m.links.filter((l) => !l.rollup);
  const nearby = new Set<number>();
  // Use a screen-space grid for dense maps. Search still indexes the full model.
  const visible = new Uint8Array(n),
    slots = new Set<number>();
  function focus(i: number) {
    blend = 0;
    selected = i;
    select(i);
    tracking = i >= 0;
    vx = vy = 0;
    target = i < 0 ? 1 : Math.max(zoom, 1.58);
    tx = ty = 0;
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
      release(true);
      previous = o.preset;
      vx = vy = 0;
    }
    const mix = slow ? 1 : 1 - Math.exp(-dt * 5);
    brain += (+(o.preset === 1) - brain) * mix;
    net += (+(o.preset === 2) - net) * mix;
    dna += (+(o.preset === 3) - dna) * mix;
    for (const [i, anim] of springs) {
      const age = (now - anim.time) / 1000,
        a = age >= 0.85 ? 0 : spring(Math.max(0, age));
      for (let k = 0; k < 3; k++)
        offsets[anim.mode]![3 * i + k] = anim.start[k]! + anim.diff[k]! * a;
      if (age >= 0.85) springs.delete(i);
    }
    if (!pointers.size) {
      if (o.preset === 3 && o.twist && !slow && playing())
        phase += dt * o.speed * 0.09;
      yaw += vx * dt;
      pitch += vy * dt;
      vx *= Math.exp(-dt * 4.9);
      vy *= Math.exp(-dt * 4.9);
      if (o.preset !== 3 && o.spin && !slow && playing() && !o.flat2d) {
        yaw += dt * o.speed * 0.01;
      }
    }
    if (o.flat2d) yaw = pitch = vx = vy = 0;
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
    const flat = document.documentElement.dataset.flat === "true";
    const palette = dark ? colors : inks;
    const t = slow ? 0 : now * 0.001,
      dt2 = slow ? 1 : 1 - Math.exp(-dt * 10);
    scale = r;
    const amounts = [1 - brain - net - dna, brain, net, dna];
    const cs = Math.cos(phase),
      sn = Math.sin(phase);
    for (let i = 0; i < n; i++) {
      const j = i * 3;
      for (let d = 0; d < 3; d++) {
        const k = j + d;
        const v =
          d === 0
            ? poses[3][j]!
            : d === 1
              ? poses[3][j + 1]! * cs - poses[3][j + 2]! * sn
              : poses[3][j + 1]! * sn + poses[3][j + 2]! * cs;
        xyz[k] =
          (poses[0][k]! + offsets[0]![k]!) * amounts[0]! +
          (poses[1][k]! + offsets[1]![k]!) * brain +
          (poses[2][k]! + offsets[2]![k]!) * net +
          (v + offsets[3]![k]!) * dna;
      }
    }
    if (!slow && playing() && !pointers.size) clock += dt;
    for (const { indices, points, seconds } of tracks) {
      const pos = ((clock % seconds) / seconds) * points.length,
        k = Math.floor(pos),
        u = pos - k;
      for (const i of indices)
        for (let d = 0; d < 3; d++) {
          const a = points[k]![d]!,
            b = points[(k + 1) % points.length]![d]!;
          xyz[3 * i + d] = xyz[3 * i + d]! + a + (b - a) * u;
        }
    }
    // Translate the whole scene before rotation, so the chosen point stays fixed at every angle.
    blend = slow ? 1 : Math.min(1, blend + dt * 3.8);
    if (drag < 0)
      for (let k = 0; k < 3; k++) {
        const goal = tracking && selected >= 0 ? xyz[3 * selected + k]! : 0;
        pivot[k] = pivot[k]! + (goal - pivot[k]!) * (blend === 1 ? 1 : dt2);
      }
    for (let i = 0; i < n; i++) {
      const x = xyz[i * 3]! - pivot[0]!,
        y = xyz[i * 3 + 1]! - pivot[1]!,
        z = xyz[i * 3 + 2]! - pivot[2]!,
        a = x * ca + z * sa,
        b = z * ca - x * sa,
        c = y * cb - b * sb,
        d = o.flat2d ? 0 : y * sb + b * cb;
      const f = (r * 3.8) / Math.max(0.5, 3.8 - d * (1 - dna));
      sx[i] = a * f;
      sy[i] = c * f;
      sz[i] = d;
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
      pivot,
      amount:
        flat || o.flat2d || !n
          ? 0
          : Math.max(0, 1 - net - dna) * o.dust * 0.0125,
      dark,
      time: t,
    };
    if (gpu) {
      if (cam.amount > 0.001 || cloudVisible) gpu.draw(cam);
      cloudVisible = cam.amount > 0.001;
    } else if (cam.amount > 0.001) {
      ctx.globalAlpha = cam.amount * (dark ? 0.64 : 0.49);
      for (let j = 0; j < dust.length; j += w < 620 ? 18 : 27) {
        const x = dust[j]! * (1 - brain) + dust[j + 3]! * brain - pivot[0]!,
          y = dust[j + 1]! * (1 - brain) + dust[j + 4]! * brain - pivot[1]!,
          z = dust[j + 2]! * (1 - brain) + dust[j + 5]! * brain - pivot[2]!;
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
      engine.color[i]
        ? PALETTE[engine.color[i]!][dark ? 0 : 1]
        : dna > 0.5
          ? (dark
              ? ["#fa48b6", "#ae57ff", "#7165ff", "#418bff"]
              : ["#d0278e", "#943ada", "#5244cd", "#1e65d9"])[
              n >= 56 ? i % 4 : (i % 2) * 3
            ]!
          : palette[brain > 0.5 ? brainColor[i]! : groups[i]! % 8]!;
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
        : (1 - 0.84 * dna) *
          o.lines *
          0.01 *
          (m.kind[i] === "doc" ? 1 : n > 900 ? 0.205 : dark ? 0.55 : 0.39);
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
      let dashed = false;
      for (const l of links) {
        if (dashed !== !!l.inferred) {
          dashed = !!l.inferred;
          ctx.setLineDash(dashed ? [2, 4] : []);
        }
        edge(l.a, l.b);
      }
      if (dashed) ctx.setLineDash([]);
    }
    const glow = flat ? 0 : o.glow / 100;
    ctx.globalCompositeOperation = dark ? "lighter" : "source-over";
    if (glow > 0)
      for (let i = 0; i < n; i++) {
        if (!visible[i]) continue;
        if (sx[i]! < -80 || sx[i]! > w + 80 || sy[i]! < -80 || sy[i]! > h + 80)
          continue;
        const dim = selected >= 0 && !nearby.has(i),
          v = i === hover || i === selected;
        const radius =
          engine.sizeMul[i]! *
          rad *
          (v ? 11 : 4 + glow * 3) *
          (m.count[i] ? 1.29 : 1);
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
        engine.sizeMul[i]! *
        rad *
        (1 + dna * (0.55 + clamp(sz[i]! * 1.55, -0.74, 0.95))) *
        (m.kind[i] === "doc" ? 1.65 : 1) *
        (v ? 1.32 : i === 0 ? 1.23 : 1) *
        (0.99 + 0.1 * sz[i]!);
      ctx.globalAlpha =
        selected >= 0 && !nearby.has(i) && !v
          ? 0.3
          : clamp(0.86 + sz[i]! * 0.26, 0.56, 1);
      ctx.fillStyle = color(i);
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
      if (!flat) {
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc(
          x,
          y,
          radius * (dark ? 0.71 - 0.44 * dna : 0.38 - 0.26 * dna),
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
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
        ? [
            hover,
            selected,
            ...pinned,
            ...order.slice(0, Math.min(n, limit * 12)),
          ]
        : [],
    );
    for (const i of ids) {
      if (i < 0 || !visible[i]) continue;
      if (
        dna > 0.5 &&
        o.labels === 1 &&
        zoom < 1.4 &&
        i !== selected &&
        i !== hover &&
        engine.labelPref[i] !== 2
      )
        continue;
      if (engine.labelPref[i] === 1) continue;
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
      (!slow && playing() && tracks.length > 0) ||
      dirty ||
      springs.size > 0 ||
      blend < 1 ||
      Math.abs(dna - +(o.preset === 3)) > 0.0005 ||
      Math.abs(target - zoom) > 0.001 ||
      Math.abs(tx - dx) + Math.abs(ty - dy) > 0.1 ||
      Math.abs(brain - +(o.preset === 1)) + Math.abs(net - +(o.preset === 2)) >
        0.0005 ||
      (!slow &&
        ((!pointers.size &&
          playing() &&
          (o.preset === 3 ? o.twist : o.spin && !o.flat2d)) ||
          Math.abs(vx) + Math.abs(vy) > 0.004))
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
    release(true);
    moving = pointers.size > 1;
    const i = hit(start.x, start.y);
    if (!moving && i >= 0 && e.button === 0 && !e.shiftKey)
      timer = window.setTimeout(() => {
        if (moving || pointers.size !== 1 || !pointers.has(e.pointerId)) return;
        moving = true;
        drag = i;
        dragMode = opts().preset;
        if (opts().followers) {
          const connected = new Set([parent[i]!]);
          for (const l of links)
            if (l.a === i || l.b === i) connected.add(l.a === i ? l.b : l.a);
          const dist = (j: number) =>
            (connected.has(j) || parent[j] === i ? 0 : 1e6) +
            Math.hypot(sx[j]! - sx[i]!, sy[j]! - sy[i]!);
          for (const j of order
            .filter((j) => j !== i && visible[j])
            .sort((a, b) => dist(a) - dist(b))
            .slice(0, opts().followers)) {
            followers.set(
              j,
              springs.get(j)?.start ??
                (Array.from(
                  offsets[dragMode]!.slice(j * 3, j * 3 + 3),
                ) as Point),
            );
            springs.delete(j);
          }
        }
        hover = i;
        const entry = springs.get(i);
        saved =
          entry?.start ??
          (Array.from(offsets[dragMode]!.slice(3 * i, 3 * i + 3)) as Point);
        springs.delete(i);
        delta = [0, 0, 0];
        const anchor = parent[i]! >= 0 ? parent[i]! : (m.childList[0] ?? i);
        link = [0, 1, 2].map(
          (d) => xyz[3 * i + d]! - xyz[3 * anchor + d]!,
        ) as Point;
        canvas.style.cursor = "grabbing";
        invalidate();
      }, 330);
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
    clearTimeout(timer);
    if (drag >= 0) {
      const units = (3.8 - sz[drag]! * (1 - dna)) / (3.8 * scale);
      delta = unproject(
        (p.x - start.x) * units,
        (p.y - start.y) * units,
        yaw,
        pitch,
      );
      const f = Math.min(1, 2.05 / Math.max(0.01, Math.hypot(...delta)));
      for (let d = 0; d < 3; d++)
        offsets[dragMode]![3 * drag + d] = saved[d]! + delta[d]! * f;
      for (const [j, start] of followers)
        for (let k = 0; k < 3; k++)
          offsets[dragMode]![3 * j + k] = start[k]! + delta[k]! * f;
      invalidate();
      return;
    }
    if (pointers.size >= 2) {
      const other = [...pointers.entries()].find(
        ([id]) => id !== e.pointerId,
      )![1];
      const dist = (q: typeof p) => Math.hypot(q.x - other.x, q.y - other.y);
      target = clamp((target * dist(p)) / Math.max(1, dist(old)), 0.33, 9);
      tx += x / 2;
      ty += y / 2;
    } else if (opts().flat2d || e.shiftKey || e.buttons === 2) {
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
    release(e.type !== "pointerup");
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
  if (scene?.camera) {
    const c = scene.camera;
    if (c.focus) focus(m.index.get(c.focus) ?? -1);
    yaw = c.yaw;
    pitch = c.pitch;
    zoom = target = c.zoom;
  }
  canvas.addEventListener("wheel", wheel, { passive: false });
  document.addEventListener("visibilitychange", invalidate);
  return {
    capture: () => ({
      yaw: yaw % (2 * Math.PI),
      pitch,
      zoom: target,
      focus: m.id[selected],
    }),
    focus,
    restore,
    restoreAll,
    refresh() {
      pinned = order.filter((i) => engine.labelPref[i] === 2);
      invalidate();
    },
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
      clearTimeout(timer);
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
