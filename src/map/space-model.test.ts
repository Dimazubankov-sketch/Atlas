import { describe, expect, it } from "vitest";
import { syntheticMap } from "./demo";
import { buildModel } from "./model";
import { spaceModel } from "./space-model";
describe("3D project map", () => {
  it("preserves identities, relations and coordinates across quality changes", () => {
    const m = buildModel(syntheticMap({ files: 310, wide: 200, links: 65 }));
    const before = JSON.stringify(m);
    const s = spaceModel(m, 1200),
      lite = spaceModel(m, 10);
    expect(JSON.stringify(m)).toBe(before);
    expect(s.poses).toEqual(lite.poses);
    expect(s.dust.length).toBe(1200 * 9);
    expect(s.dust.every(Number.isFinite)).toBe(true);
    for (const points of s.poses) {
      expect(points.length).toBe(m.n * 3);
      expect(points.every(Number.isFinite)).toBe(true);
      const unique = new Set(
        m.id.map((_, i) => points.slice(i * 3, i * 3 + 3).join(",")),
      );
      expect(unique.size).toBe(m.n);
    }
    expect(new Set(s.groups).size).toBeGreaterThan(4);
  });
});
