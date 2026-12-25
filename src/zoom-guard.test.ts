import { describe, expect, test } from "vitest";
import { installZoomGuard, type ZoomGuardEnv } from "./zoom-guard";

function env(touch: boolean, scale = 1) {
  const fns = new Map<string, (e: Event) => void>();
  const e: ZoomGuardEnv & { scaleNow: number } = {
    touch,
    scaleNow: scale,
    scale: () => e.scaleNow,
    listen: (type, fn) => void fns.set(type, fn),
  };
  const fire = (type: string, touches = 0) => {
    let prevented = false;
    fns.get(type)?.({ touches: Array.from({ length: touches }), cancelable: true, preventDefault: () => (prevented = true) } as unknown as Event);
    return prevented;
  };
  return { e, fire, fns };
}

describe("zoom guard (Atlas in a Voidex window, touch screens)", () => {
  test("a pinch on a Atlas screen is not a page zoom; one finger, a zoomed page and computers are untouched", () => {
    const t = env(true);
    expect(installZoomGuard(t.e)).toBe(true);
    expect(t.fire("gesturestart")).toBe(true);
    expect(t.fire("gesturechange")).toBe(true);
    expect(t.fire("touchmove", 2)).toBe(true);
    expect(t.fire("touchmove", 1)).toBe(false); // scrolling stays
    t.e.scaleNow = 2; // already zoomed in (accessibility, an earlier zoom): it can always be zoomed back out
    expect(t.fire("gesturestart")).toBe(false);
    expect(t.fire("touchmove", 2)).toBe(false);
    const desk = env(false);
    expect(installZoomGuard(desk.e)).toBe(false);
    expect(desk.fns.size).toBe(0);
  });
});
