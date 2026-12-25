/**
 * Atlas on a touch screen does not zoom the page by accident.
 *
 * Inside a Voidex window Atlas is another origin: Voidex's own guard (apps/web/src/lib/zoom-guard.ts there) never
 * sees the touches that land in this frame, and a pinch on a Atlas screen magnified the whole Voidex page with no
 * obvious way back. This is the same guard on this side.
 *
 * Only the browser's page zoom by touch is stopped. Kept: the map's own zoom (pointer events, which still arrive),
 * system accessibility (iOS Zoom, Android magnification, text size), Ctrl / ⌘ + / − and trackpad zoom on computers,
 * the viewport meta. A page that is already zoomed in may always be pinched back out.
 */
export interface ZoomGuardEnv {
  touch: boolean;
  scale: () => number;
  listen: (type: "gesturestart" | "gesturechange" | "touchmove", fn: (e: Event) => void) => void;
}

export function installZoomGuard(env: ZoomGuardEnv = browserEnv()) {
  if (!env.touch) return false;
  const zoomedIn = () => env.scale() > 1.01;
  // Safari's pinch (iOS ignores user-scalable=no).
  const gesture = (e: Event) => {
    if (!zoomedIn()) e.preventDefault();
  };
  env.listen("gesturestart", gesture);
  env.listen("gesturechange", gesture);
  // Chrome, Android and Safari: two fingers moving are never a page zoom. Pointer events, which the map's own pinch
  // uses, are still delivered (this cancels only the browser's default action).
  env.listen("touchmove", (e) => {
    const t = e as TouchEvent;
    if (t.touches && t.touches.length > 1 && t.cancelable && !zoomedIn()) t.preventDefault();
  });
  return true;
}

function browserEnv(): ZoomGuardEnv {
  return {
    touch: typeof window !== "undefined" && (window.matchMedia?.("(pointer: coarse)").matches || "ontouchstart" in window),
    scale: () => window.visualViewport?.scale ?? 1,
    listen: (type, fn) => document.addEventListener(type, fn, { passive: false, capture: true }),
  };
}
