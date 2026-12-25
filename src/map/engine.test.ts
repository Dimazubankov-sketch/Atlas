import { describe, expect, it } from "vitest";
import { infraDemoMap, syntheticMap } from "./demo";
import { MAX_PX, MAX_PX_ROOT, MapEngine } from "./engine";
import { TERRITORY, layoutMap } from "./layout";
import { GROUP_MAX, buildModel, pathOf, realParent } from "./model";

/** Runs the engine for `seconds` of simulated time at 60 frames a second. */
function run(e: MapEngine, seconds: number, t0 = 0) {
  let t = t0;
  for (let i = 0; i < Math.round(seconds * 60); i++) e.tick((t += 1 / 60));
  return t;
}
function engine(files: number, opts: Parameters<typeof syntheticMap>[0] | object = {}, w = 1280, h = 800) {
  const model = buildModel(syntheticMap({ files, ...opts }));
  const e = new MapEngine(model);
  e.setViewport(w, h);
  e.fit(false);
  return e;
}

describe("model", () => {
  it("keeps every real node, parents first; a huge folder becomes the first entries and «ещё N» groups", () => {
    const dto = syntheticMap({ files: 300, wide: 500 });
    const m = buildModel(dto);
    const real = m.kind.filter((k) => k !== "group").length;
    expect(real).toBe(dto.nodes.length);
    for (let i = 0; i < m.n; i++) {
      expect(m.parent[i]!).toBeLessThan(i);
      expect(m.childStart[i + 1]! - m.childStart[i]!).toBeLessThanOrEqual(GROUP_MAX);
    }
    const wide = m.label.indexOf("generated");
    expect(m.count[wide]).toBe(500);
    expect(m.below[wide]).toBe(500);
    const group = m.childList[m.childStart[wide + 1]! - 1]!;
    expect(m.kind[group]).toBe("group");
    expect(m.label[group]).toBe(`ещё ${500 - (GROUP_MAX - 1)}`);
    expect(m.id[group]).toMatch(/^atlas:group\/[0-9a-f-]{36}\/0$/);
    // The rest is split into numbered parts, not chained: 461 entries are two levels deep, not twelve.
    const parts = Array.from(m.childList.subarray(m.childStart[group]!, m.childStart[group + 1]!));
    expect(parts.map((i) => m.label[i])).toEqual(Array.from({ length: 12 }, (_, i) => `№ ${40 + i * 40}–${Math.min(500, 79 + i * 40)}`));
    expect(Math.max(...Array.from(m.depth))).toBeLessThan(16);
    // A file inside a group still has its real path and its real folder.
    const deep = m.label.indexOf("chunk-0499.js");
    expect(pathOf(m, deep)).toBe("generated/chunk-0499.js");
    expect(realParent(m, deep)).toBe(wide);
    expect(new Set(m.id).size).toBe(m.n);
  });

  it("keeps relations of other kinds and their many-to-many shape", () => {
    const m = buildModel(infraDemoMap());
    const runsOn = m.links.filter((l) => l.kind === "runs_on");
    const web = m.label.indexOf("Веб-приложение"), s2 = m.label.indexOf("vps-02");
    expect(runsOn.filter((l) => l.a === web).length).toBe(3); // one app on three servers
    expect(runsOn.filter((l) => l.b === s2).length).toBe(3); // one server with three apps
    expect(m.kind.filter((k) => k === "source").length).toBe(2); // one project, two repositories
  });
});

describe("layout", () => {
  it("is the same every time, and no two siblings' territories overlap", () => {
    const m = buildModel(syntheticMap({ files: 1500, seed: 7 }));
    const a = layoutMap(m), b = layoutMap(m);
    expect(Array.from(a.x)).toEqual(Array.from(b.x));
    expect(Array.from(a.r)).toEqual(Array.from(b.r));
    for (let p = 0; p < m.n; p++) {
      const kids = Array.from(m.childList.subarray(m.childStart[p]!, m.childStart[p + 1]!));
      for (const c of kids) {
        // inside the parent's territory, outside the parent's ball
        const d = Math.hypot(a.ox[c]!, a.oy[c]!);
        expect(d + a.reach[c]! * a.r[c]!).toBeLessThanOrEqual(TERRITORY * a.r[p]! * 1.0001);
        expect(d - a.r[c]!).toBeGreaterThan(a.r[p]!);
      }
      for (let i = 0; i < kids.length; i++) {
        for (let j = i + 1; j < kids.length; j++) {
          const A = kids[i]!, B = kids[j]!;
          const dist = Math.hypot(a.x[A]! - a.x[B]!, a.y[A]! - a.y[B]!);
          expect(dist, `${m.label[A]} / ${m.label[B]}`).toBeGreaterThan((a.reach[A]! * a.r[A]! + a.reach[B]! * a.r[B]!) * 0.9);
        }
      }
    }
  });

  it("a saved position replaces the computed one and carries the subtree; sizes do not change", () => {
    const m = buildModel(syntheticMap({ files: 200 }));
    const base = layoutMap(m);
    const dir = m.kind.indexOf("dir");
    const child = m.childList[m.childStart[dir]!]!;
    const moved = layoutMap(m, { [m.id[dir]!]: { x: 5, y: -3 } });
    const p = m.parent[dir]!;
    expect(moved.x[dir]! - moved.x[p]!).toBeCloseTo(5 * base.r[p]!, 9);
    expect(moved.y[dir]! - moved.y[p]!).toBeCloseTo(-3 * base.r[p]!, 9);
    expect(moved.x[child]! - moved.x[dir]!).toBeCloseTo(base.x[child]! - base.x[dir]!, 9);
    expect(Array.from(moved.r)).toEqual(Array.from(base.r));
  });
});

describe("level of detail", () => {
  it("the overview shows the project, the repository and the top level, not the files below", () => {
    const e = engine(1500);
    run(e, 1);
    const depths = e.active.map((i) => e.model.depth[i]!);
    expect(Math.min(...depths)).toBe(0);
    expect(e.alive).toBeGreaterThan(3);
    expect(e.alive).toBeLessThan(200);
    expect(e.level()).toBe(0);
    expect(e.screenRadius(0)).toBeLessThanOrEqual(MAX_PX_ROOT);
  });

  it("zooming in brings the next levels out of their parents; zooming out folds them back", () => {
    const e = engine(1500);
    let t = run(e, 1);
    const before = new Set(e.active);
    const dir = e.model.kind.findIndex((k, i) => k === "dir" && e.model.depth[i] === 2 && e.model.count[i]! > 3);
    e.focus(dir);
    t = run(e, 2, t);
    const kids = Array.from(e.model.childList.subarray(e.model.childStart[dir]!, e.model.childStart[dir + 1]!));
    expect(kids.some((c) => e.on[c] === 1 && !before.has(c))).toBe(true);
    expect(e.screenRadius(dir)).toBeGreaterThan(30);
    // They settle exactly at their rest positions.
    for (const c of kids.filter((c) => e.on[c] === 1)) {
      expect(Math.abs(e.px[c]! - e.layout.x[c]!) * e.k).toBeLessThan(0.5); // within half a pixel after two seconds
      expect(e.alpha[c]).toBe(1);
    }
    e.setCamera({ x: e.cx, y: e.cy, k: e.kMin });
    t = run(e, 2, t);
    expect(kids.every((c) => e.on[c] === 0 || before.has(c))).toBe(true);
  });

  it("never keeps more nodes alive than the budget, wherever the camera goes in a 50 000 file project", () => {
    const e = engine(50_000, { wide: 3000, seed: 3 });
    expect(e.model.n).toBeGreaterThan(50_000);
    let t = 0, most = 0;
    const visit = Array.from({ length: 40 }, (_, j) => Math.floor(((j + 1) * e.model.n) / 41));
    for (const i of visit) {
      e.focus(i);
      for (let f = 0; f < 90; f++) {
        e.tick((t += 1 / 60));
        most = Math.max(most, e.active.length);
      }
      expect(e.on[i]).toBe(1); // the node we went to is there
      expect(e.screenRadius(i)).toBeGreaterThanOrEqual(20);
    }
    expect(most).toBeLessThanOrEqual(e.budget + 400); // alive ≤ budget; a few more may still be fading out
    expect(e.alive).toBeLessThanOrEqual(e.budget);
  });

  it("a node is never drawn larger than its cap or the person's factor of it", () => {
    const e = engine(300);
    const dir = e.model.kind.indexOf("dir");
    e.setNodeSize(dir, 1.6);
    e.setCamera({ x: e.layout.x[dir]!, y: e.layout.y[dir]!, k: e.kMax });
    expect(e.screenRadius(dir)).toBeCloseTo(MAX_PX * 1.6, 3);
    e.setNodeSize(dir, 99);
    expect(e.screenRadius(dir)).toBeCloseTo(MAX_PX * 1.6, 3);
  });
});

describe("physics", () => {
  const pick = (e: MapEngine) => {
    // A folder on screen with children on screen, and its parent.
    const dir = e.active.find((i) => e.model.kind[i] === "dir" && e.model.depth[i] === 2 && e.model.count[i]! > 2)!;
    e.focus(dir);
    return dir;
  };

  it("at rest nothing moves and every node is exactly on its layout position", () => {
    const e = engine(800);
    run(e, 6);
    e.settings.intensity = 0;
    const t = run(e, 2, 6);
    for (const i of e.active) {
      expect(e.px[i]).toBe(e.layout.x[i]);
      expect(e.py[i]).toBe(e.layout.y[i]);
    }
    expect(e.tick(t + 1 / 60)).toBe(false); // asleep: no more frames asked for
  });

  it("dragging a node: children trail behind with a lag, the parent gives way a little, siblings follow the parent", () => {
    const e = engine(800);
    let t = run(e, 1);
    const dir = pick(e);
    t = run(e, 2, t);
    const m = e.model, l = e.layout;
    const child = Array.from(m.childList.subarray(m.childStart[dir]!, m.childStart[dir + 1]!)).find((c) => e.on[c] === 1)!;
    const parent = m.parent[dir]!;
    const sibling = Array.from(m.childList.subarray(m.childStart[parent]!, m.childStart[parent + 1]!)).find((c) => c !== dir && e.on[c] === 1)!;
    const sx = e.sx(e.px[dir]!), sy = e.sy(e.py[dir]!);
    e.dragStart(dir, sx, sy);
    // Move the hand 120 px right over 0.2 s.
    for (let f = 1; f <= 12; f++) {
      e.dragMove(sx + f * 10, sy);
      e.tick((t += 1 / 60));
    }
    const moved = 120 / e.k;
    expect(e.px[dir]! - l.x[dir]!).toBeCloseTo(moved, 6);
    const lag = e.px[child]! - l.x[child]!;
    expect(lag).toBeGreaterThan(moved * 0.15); // already following…
    expect(lag).toBeLessThan(moved * 0.95); // …but behind
    // Hold: the net comes to a balance.
    for (let f = 0; f < 150; f++) {
      e.dragMove(sx + 120, sy);
      e.tick((t += 1 / 60));
    }
    expect((e.px[child]! - l.x[child]! - moved) * e.k).toBeCloseTo(0, 1); // children catch up fully
    const give = (e.px[parent]! - l.x[parent]!) / moved;
    expect(give).toBeGreaterThan(0.1);
    expect(give).toBeLessThan(0.4); // the parent gives way, but less
    expect((e.px[sibling]! - l.x[sibling]!) / moved).toBeCloseTo(give, 2); // siblings go with the parent
    const grand = m.parent[parent]!;
    if (grand >= 0) expect((e.px[grand]! - l.x[grand]!) / moved).toBeLessThan(give * 0.5); // and it fades up the chain
  });

  it("release: the node stays where it was put, the rest returns, the saved offset reproduces the place", () => {
    const e = engine(800);
    let t = run(e, 1);
    const dir = pick(e);
    t = run(e, 2, t);
    const m = e.model;
    const parent = m.parent[dir]!;
    const restParent = [e.layout.x[parent]!, e.layout.y[parent]!];
    const sx = e.sx(e.px[dir]!), sy = e.sy(e.py[dir]!);
    e.dragStart(dir, sx, sy);
    for (let f = 1; f <= 20; f++) {
      e.dragMove(sx + f * 6, sy - f * 3);
      e.tick((t += 1 / 60));
    }
    for (let f = 0; f < 20; f++) e.tick((t += 1 / 60)); // the hand rests before letting go
    const drop = [e.px[dir]!, e.py[dir]!];
    const saved = e.dragEnd()!;
    t = run(e, 6, t);
    expect(e.px[dir]).toBeCloseTo(drop[0]!, 6);
    expect(e.py[dir]).toBeCloseTo(drop[1]!, 6);
    expect(e.px[parent]).toBeCloseTo(restParent[0]!, 6); // the parent is back
    expect(saved.id).toBe(m.id[dir]);
    // A fresh engine with the saved offset puts the node at the same world position.
    const again = new MapEngine(m, { settings: {}, nodes: { [saved.id]: { x: saved.x, y: saved.y } } });
    expect(again.layout.x[dir]).toBeCloseTo(drop[0]!, 6);
    expect(again.layout.y[dir]).toBeCloseTo(drop[1]!, 6);
    // The subtree came along.
    const child = m.childList[m.childStart[dir]!]!;
    expect(again.layout.x[child]! - again.layout.x[dir]!).toBeCloseTo(e.layout.x[child]! - e.layout.x[dir]!, 9);
    // «Вернуть исходное расположение».
    e.resetPositions();
    run(e, 3, t);
    expect(e.layout.x[dir]).toBeCloseTo(layoutMap(m).x[dir]!, 9);
  });

  it("a node dragged far outside its parent's territory stays on the map", () => {
    const e = engine(800);
    let t = run(e, 1);
    const dir = pick(e);
    t = run(e, 2, t);
    const sx = e.sx(e.px[dir]!), sy = e.sy(e.py[dir]!);
    e.dragStart(dir, sx, sy);
    e.dragMove(sx + 900, sy + 500);
    e.tick((t += 1 / 60));
    for (let f = 0; f < 10; f++) e.tick((t += 1 / 60));
    e.dragEnd();
    e.setCamera({ x: e.px[dir]!, y: e.py[dir]!, k: e.k });
    run(e, 2, t);
    expect(e.on[dir]).toBe(1);
  });

  it("stays stable and bounded under a fast, long drag (no explosion, no NaN)", () => {
    const e = engine(3000, { links: 200 });
    let t = run(e, 1);
    const dir = pick(e);
    t = run(e, 2, t);
    const sx = e.sx(e.px[dir]!), sy = e.sy(e.py[dir]!);
    e.dragStart(dir, sx, sy);
    for (let f = 0; f < 600; f++) {
      e.dragMove(sx + Math.sin(f / 3) * 400, sy + Math.cos(f / 5) * 300);
      e.tick((t += 1 / 30)); // a slow device: 30 frames a second
    }
    e.dragEnd();
    run(e, 8, t);
    for (const i of e.active) {
      expect(Number.isFinite(e.px[i]!) && Number.isFinite(e.py[i]!)).toBe(true);
      expect(Math.hypot(e.px[i]! - e.layout.x[i]!, e.py[i]! - e.layout.y[i]!)).toBeLessThan(1e-3);
    }
  });
});

describe("camera and motion settings", () => {
  it("zoom keeps the point under the cursor, stays within its limits, and a flight ends exactly on its target", () => {
    const e = engine(500);
    let t = run(e, 1);
    const wx = e.wx(900), wy = e.wy(200);
    e.zoomAt(900, 200, 3);
    t = run(e, 1.5, t);
    expect(e.sx(wx)).toBeCloseTo(900, 3);
    expect(e.sy(wy)).toBeCloseTo(200, 3);
    for (let i = 0; i < 200; i++) e.zoomAt(640, 400, 2, false);
    expect(e.k).toBe(e.kMax);
    for (let i = 0; i < 200; i++) e.zoomAt(640, 400, 0.5, false);
    expect(e.k).toBe(e.kMin);
    e.flyTo(12, -7, 2);
    run(e, 2, t);
    expect([e.cx, e.cy, e.k]).toEqual([12, -7, 2]);
  });

  it("an open panel shifts the free area: the focused node lands in the middle of what is left", () => {
    const e = engine(500);
    e.setInset({ right: 360 }, false);
    const dir = e.model.kind.indexOf("dir");
    e.focus(dir);
    run(e, 2);
    expect(e.sx(e.layout.x[dir]!)).toBeCloseTo((1280 - 360) / 2, 3);
    expect(e.sy(e.layout.y[dir]!)).toBeCloseTo(400, 3);
  });

  it("reduced motion and «анимации выключены»: no drift, no springs, no flights; the engine sleeps at once", () => {
    for (const off of [(e: MapEngine) => (e.reducedMotion = true), (e: MapEngine) => e.setSettings({ animations: false })]) {
      const e = engine(500);
      off(e);
      const dir = e.model.kind.indexOf("dir");
      e.focus(dir);
      expect([e.cx, e.cy]).toEqual([e.layout.x[dir], e.layout.y[dir]]); // already there
      e.tick(1);
      expect(e.ambient).toBe(0);
      expect(e.tick(1 + 1 / 60)).toBe(false);
      for (const i of e.active) expect(e.alpha[i]).toBe(1); // nothing fades in
      const sx = e.sx(e.px[dir]!), sy = e.sy(e.py[dir]!);
      const child = Array.from(e.model.childList.subarray(e.model.childStart[dir]!, e.model.childStart[dir + 1]!)).find((c) => e.on[c] === 1);
      e.dragStart(dir, sx, sy);
      e.dragMove(sx + 50, sy);
      e.tick(2);
      if (child !== undefined) expect(e.px[child]! - e.layout.x[child]!).toBeCloseTo(50 / e.k, 6); // follows at once, rigidly
      e.dragEnd();
    }
  });

  it("idle motion: on by default, quiet while a panel is open, off in the simplified mode", () => {
    const e = engine(500);
    let t = run(e, 3);
    expect(e.ambient).toBeCloseTo(0.5, 2);
    e.calm = 1;
    t = run(e, 3, t);
    expect(e.ambient).toBeLessThan(0.06);
    e.calm = 0;
    e.setSettings({ simplified: true });
    run(e, 3, t);
    expect(e.ambient).toBe(0);
  });
});

describe("what the map shows", () => {
  it("has no kind for a person or an agent: the map is the project's structure, not its team (decision 26)", async () => {
    const { MAP_NODE_KINDS } = await import("@atlas/shared");
    expect(MAP_NODE_KINDS as readonly string[]).not.toContain("person");
    expect(MAP_NODE_KINDS as readonly string[]).not.toContain("agent");
    for (const n of infraDemoMap().nodes) expect(["person", "agent"]).not.toContain(n[2]);
  });
});
