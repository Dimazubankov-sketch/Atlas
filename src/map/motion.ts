import type { Point } from "./space-model";
// Inverse of the view rotation for motion parallel to the screen.
export function unproject(
  x: number,
  y: number,
  yaw: number,
  pitch: number,
): Point {
  const sa = Math.sin(yaw),
    ca = Math.cos(yaw),
    sb = Math.sin(pitch);
  return [x * ca + y * sb * sa, y * Math.cos(pitch), x * sa - y * sb * ca];
}
export function spring(t: number) {
  return Math.exp(-8 * t) * (Math.cos(16 * t) + 0.5 * Math.sin(16 * t));
}
export function stretched(delta: Point, link: Point) {
  return (
    Math.hypot(...delta) > 0.54 ||
    Math.hypot(...link.map((x, i) => x + delta[i]!)) >
      Math.hypot(...link) + 0.34
  );
}
