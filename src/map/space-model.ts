import type { MapModel } from "./model";
export const presets = ["Вселенная", "Мозг", "Сеть", "ДНК"] as const;
export type Preset = (typeof presets)[number];
export type Point = [number, number, number];
export const colors = [
  "#9066ff",
  "#17c8d9",
  "#ff7193",
  "#5484ff",
  "#efa74b",
  "#db68fa",
  "#39dca8",
  "#939aff",
];
export const inks = [
  "#6837d8",
  "#008292",
  "#cd336b",
  "#255be1",
  "#be6300",
  "#a429c0",
  "#008969",
  "#5850be",
];
const tau = Math.PI * 2;
function random(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
type Rand = () => number;
const normal = (r: Rand) =>
  Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.sin(r() * tau);
export function brain(r: Rand, outer = false): Point {
  const t = r();
  if (t < 0.073) {
    // Tapered stem with a bend below the cerebellum.
    const f = r(),
      rad = (0.048 + 0.083 * (1 - f) ** 4) * Math.sqrt(r()),
      a = tau * r();
    return [
      -0.13 + 0.12 * Math.sin(4 * f) + rad * Math.cos(a),
      0.13 + 0.72 * f,
      rad * Math.sin(a),
    ];
  }
  const a = tau * r(),
    y = 2 * r() - 1,
    w = Math.sqrt(1 - y * y);
  let x = w * Math.cos(a),
    z = w * Math.sin(a);
  if (t < 0.205) {
    const rad = 0.84 + 0.12 * r() + 0.045 * Math.sin(y * 46 + z * 5);
    return [
      -0.41 + 0.34 * x * rad,
      0.187 + 0.217 * y * rad - 0.047 * x,
      0.385 * z * rad,
    ];
  }
  // Longitudinal fissure, asymmetric frontal and occipital lobes, shallow cortical folds.
  const groove = Math.pow(
    0.5 +
      0.5 *
        Math.cos(
          21 * x + 4 * Math.sin(y * 5 + z * 6) + 1.8 * Math.sin(12 * z - y * 4),
        ),
    6,
  );
  const fold =
    0.027 * Math.sin(y * 18 + 3 * Math.sin(z * 9 + x * 6)) +
    0.018 * Math.cos(z * 16 + x * 12);
  const f =
    (outer ? 1 : r() < 0.17 ? 0.97 * Math.cbrt(r()) : 0.95 + 0.05 * r()) *
    (1 - 0.073 * groove + fold);
  const seam = 0.12 * Math.exp(-Math.abs(z) * 22);
  return [
    x * 0.948 * f + 0.026 * y,
    -0.272 +
      y * f * (0.559 + 0.065 * x) +
      0.041 * x +
      0.113 * x * x -
      seam * y +
      0.092 * Math.exp(-((x - 0.22) ** 2) * 9) * Math.max(0, y),
    z * 0.668 * f + 0.037 * Math.sign(z),
  ];
}
function hue([x, y, z]: Point) {
  if (y > 0.34) return Math.floor((y - 0.34) * 11) % 8;
  if (x < -0.24 && y > 0.04) return 4;
  if (y > 0.02 && x < 0.5) return 5;
  if (x < -0.53) return 2;
  if (x < -0.2) return 0;
  if (x < 0.28) return 3;
  return y + z * 0.22 < -0.25 ? 1 : 6;
}
const hubs: Point[] = [
  [0, 0, 0.06],
  [-0.625, -0.25, 0.06],
  [0.52, 0.235, 0.23],
  [-0.39, 0.47, -0.25],
  [0.71, -0.32, -0.17],
  [0.015, -0.565, -0.11],
  [0.062, 0.57, 0.1],
  [-0.81, 0.15, 0.2],
  [0.31, -0.35, 0.5],
  [-0.32, -0.32, -0.54],
  [0.83, 0.078, -0.27],
  [-0.12, 0.245, -0.68],
];
function galaxy(r: Rand, k: number, core: boolean): Point {
  const [x, y, z] = hubs[k % hubs.length]!;
  const radius =
    (k === 0 ? 0.32 : k <= 3 ? 0.34 : 0.195) *
    Math.min(1.42, Math.abs(normal(r)) * 0.51 + 0.025);
  const a = (Math.floor(r() * 3) * tau) / 3 + radius * 12 + normal(r) * 0.38;
  const tilt = k * 2.334,
    dx = radius * Math.cos(a),
    dy = radius * 0.56 * Math.sin(a);
  return [
    x + dx * Math.cos(tilt) - dy * Math.sin(tilt),
    y + dy * Math.cos(tilt) + dx * Math.sin(tilt),
    z + normal(r) * (core ? 0.12 : 0.048) + dy * 0.94,
  ];
}
export function spaceModel(m: MapModel, count: number) {
  const r = random(861),
    n = m.n;
  const poses = [
    new Float32Array(n * 3),
    new Float32Array(n * 3),
    new Float32Array(n * 3),
    new Float32Array(n * 3),
  ] as const;
  const top = new Int32Array(n),
    groups = new Uint8Array(n),
    brainColor = new Uint8Array(n);
  // Subtrees share a cluster. Split through long single-child stems.
  let g = 0;
  for (let i = 1; i < n; i++) {
    const p = m.parent[i]!;
    if (p < 0 || m.kind[i] === "source") continue;
    if (
      !top[p] ||
      m.below[i]! > n * 0.46 ||
      (g < 11 &&
        (m.count[i]! >= 2 || !["file", "dir", "group"].includes(m.kind[i]!)))
    ) {
      top[i] = i;
      groups[i] = 1 + (g++ % 11);
    } else {
      top[i] = top[p]!;
      groups[i] = groups[p]!;
    }
  }
  // Keep large branches separated, even when seen from the initial angle.
  const anchors: Point[] = [
    [0, -0.21, 0.6],
    [-0.64, -0.41, 0.44],
    [0.56, 0.008, 0.42],
    [-0.43, 0.18, -0.24],
    [0.71, -0.35, -0.3],
    [-0.09, -0.68, 0.32],
    [0.13, 0.18, 0.4],
    [-0.85, -0.17, -0.29],
    [0.31, -0.46, 0.53],
    [-0.35, -0.23, -0.61],
    [0.81, -0.087, 0.23],
    [-0.11, -0.14, -0.59],
  ];
  for (let i = 0; i < n; i++) {
    const k = groups[i]!,
      p = m.parent[i]!,
      root = m.kind[i] === "project";
    const center = top[i] === i && i < 12;
    const a: Point = root ? [0, 0, 0] : center ? hubs[k]! : galaxy(r, k, true);
    const b: Point = root
      ? [0, -0.24, 0.27]
      : center
        ? anchors[k]!
        : brain(r, true);
    if (top[i] && top[i] !== i && i % 3 !== 0) {
      const j = anchors[k]!;
      for (let d = 0; d < 3; d++)
        b[d] = b[d]! * 0.25 + j[d]! * 0.75 + normal(r) * 0.074;
    }
    // Two outer strands with smaller beads between them, along the X axis.
    const lanes = n >= 56 ? 4 : n >= 12 ? 2 : 1,
      cols = Math.ceil(n / lanes);
    const u = Math.floor(i / lanes) / Math.max(1, cols - 1),
      theta = 6.8 * u + 0.28;
    const rail =
      lanes === 1 ? (i % 2 ? 1 : -1) : (2 * (i % lanes)) / (lanes - 1) - 1;
    poses[3].set(
      [
        cols === 1 ? 0 : 1.85 * (u - 0.5),
        0.34 * rail * Math.cos(theta),
        0.34 * rail * Math.sin(theta),
      ],
      i * 3,
    );
    poses[0].set(a, i * 3);
    poses[1].set(b, i * 3);
    brainColor[i] = hue(b);
    const f = (i + 0.5) / n,
      angle = i * 2.39996,
      rad = Math.sqrt(1 - (2 * f - 1) ** 2);
    const sphere = [
      rad * Math.cos(angle),
      1.5 * f - 0.75,
      rad * Math.sin(angle),
    ];
    for (let d = 0; d < 3; d++)
      poses[2][3 * i + d] = root
        ? 0
        : sphere[d]! * 0.72 + (p >= 0 ? poses[2][3 * p + d]! * 0.34 : 0);
    if(m.kind[i]==="doc"&&p<0){
      groups[i]=i%8
      const len=Math.min(.88,.37*Math.sqrt(i))
      poses[2].set([len*Math.cos(angle),len*Math.sin(angle),i?.16*Math.sin(i):0],3*i)
    }
  }
  // Decorative dust never enters hit-testing, labels, counts or the dependency graph.
  const dust = new Float32Array(count * 9);
  for (let i = 0; i < count; i++) {
    const k = Math.floor(
      r() ** 1.38 * Math.min(hubs.length, Math.max(4, g + 1)),
    );
    const a = galaxy(r, k, false),
      b = brain(r);
    if (i % 13 === 0) {
      a[0] = normal(r) * 0.89;
      a[1] = normal(r) * 0.62;
      a[2] = normal(r) * 0.51;
    }
    dust.set([...a, ...b, k % 8, hue(b), r()], i * 9);
  }
  return { poses, dust, groups, brainColor };
}
