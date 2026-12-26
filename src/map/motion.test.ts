import { it, expect, vi } from "vitest";
import { spring, stretched } from "./motion";
import { orbit, initial } from "./orbit";
import { MapEngine } from "./engine";
import { buildModel } from "./model";
import { syntheticMap } from "./demo";
it("accepts a short move and overshoots when stretched", () => {
  expect(stretched([0.12, 0, 0], [0.25, 0, 0])).toBe(false);
  expect(stretched([0.4, 0, 0], [0.25, 0, 0])).toBe(true);
  expect(spring(0)).toBe(1);
  expect(spring(0.19)).toBeLessThan(0);
  expect(Math.abs(spring(0.85))).toBeLessThan(0.002);
});
it("pins the camera during pointer rotation, persists a short hold-drag and returns an overstretched node", () => {
  vi.useFakeTimers();
  try {
    let frame: (t: number) => void;
    const arcs: number[][] = [];
    const ctx = new Proxy(
      {
        arc: (...args: number[]) => {
          expect(args[2]).toBeGreaterThan(0);
          arcs.push(args);
        },
      },
      { get: (o: any, k) => o[k] ?? (() => {}) },
    );
    const canvas: any = {
      getContext: () => ctx,
      getBoundingClientRect: () => ({
        width: 800,
        height: 800,
        left: 0,
        top: 0,
      }),
      addEventListener() {},
      removeEventListener() {},
      style: {},
      setPointerCapture() {},
    };
    const doc = {
      documentElement: { dataset: {} },
      addEventListener() {},
      removeEventListener() {},
    };
    class Observer {
      constructor(private cb: () => void) {}
      observe() {
        this.cb();
      }
      disconnect() {}
    }
    for (const [k, v] of Object.entries({
      document: doc,
      window: globalThis,
      innerWidth: 800,
      devicePixelRatio: 1,
      MutationObserver: Observer,
      ResizeObserver: Observer,
      matchMedia: () => ({ matches: false }),
      requestAnimationFrame: (cb: any) => {
        frame = cb;
        return 1;
      },
      cancelAnimationFrame() {},
    }))
      vi.stubGlobal(k, v);
    const m = buildModel(syntheticMap({ files: 15 })),
      view = { settings: {}, nodes: {} },
      save = vi.fn(),
      select = vi.fn();
    const options = { ...initial, glow: 0, dust: 0, labels: 0, twist: false };
    const api = orbit(
      m,
      canvas,
      canvas,
      () => options,
      new MapEngine(m, view),
      view,
      save,
      select,
    );
    function tick(n = 1) {
      while (n--) {
        vi.advanceTimersByTime(32);
        arcs.length = 0;
        frame(performance.now());
      }
    }
    const event = (x: number, y: number, type = "pointermove") => ({
      pointerId: 1,
      button: 0,
      timeStamp: performance.now(),
      clientX: x,
      clientY: y,
      type,
    });
    tick();
    const [x, y] = arcs.at(-1)!;
    canvas.onpointerdown(event(x!, y!));
    canvas.onpointerup(event(x!, y!, "pointerup"));
    tick(20);
    const centered = () =>
      expect(arcs.some((a) => a[0] === 400 && a[1] === 400 && a[2]! > 9)).toBe(
        true,
      );
    centered();
    canvas.onpointerdown(event(120, 120));
    canvas.onpointermove(event(360, 230));
    canvas.onpointerup(event(360, 230, "pointerup"));
    tick(30);
    centered();
    for (const distance of [25, 370]) {
      canvas.onpointerdown(event(400, 400));
      tick(12);
      canvas.onpointermove(event(400 + distance, 400));
      tick();
      canvas.onpointerup(event(400 + distance, 400, "pointerup"));
      tick(30);
      centered();
    }
    expect(save).toHaveBeenCalledTimes(1);
    expect(Object.keys(save.mock.calls[0]![0].nodes)).toHaveLength(4)
    options.followers=0
    canvas.onpointerdown(event(400,400))
    tick(12)
    canvas.onpointermove(event(413,400))
    tick()
    canvas.onpointerup(event(413,400,"pointerup"))
    tick(30)
    expect(Object.keys(save.mock.calls[1]![0].nodes)).toHaveLength(1)
    options.preset = 3;
    tick(55);
    api.rotate(1.7, 0);
    tick();
    centered();
    api.dispose();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
