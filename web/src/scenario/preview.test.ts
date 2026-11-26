import { describe, expect, it } from "vitest";
import { draftFromScenario, type ScenarioDraft } from "./draft";
import { PREVIEW_SIZE, previewBodies } from "./preview";

const body = (x: number, y: number, vx: number, vy: number, mass: number) => ({
  position: { x, y, z: 0 },
  velocity: { x: vx, y: vy, z: 0 },
  mass,
});
const draft = (
  agents: Record<string, ReturnType<typeof body>>,
): ScenarioDraft => draftFromScenario({ agents });
const inBox = (v: number) => v > 0 && v < PREVIEW_SIZE;

describe("previewBodies", () => {
  it("fits every body into the box on one scale, with y pointing up", () => {
    const [earth, moon] = previewBodies(
      draft({ Earth: body(0, 0, 0, 0, 1), Moon: body(60, 0, 0, 0.13, 0.0123) }),
    );
    expect([earth.name, moon.name]).toEqual(["Earth", "Moon"]);
    expect([earth.x, moon.x].every(inBox)).toBe(true);
    expect(moon.x).toBeGreaterThan(earth.x);
    expect(moon.y).toBeCloseTo(earth.y); // same y in the data, same height on screen
    const [, up] = previewBodies(
      draft({ A: body(0, 0, 0, 0, 1), B: body(0, 10, 0, 0, 1) }),
    );
    expect(up.y).toBeLessThan(PREVIEW_SIZE / 2); // +y is drawn higher (smaller SVG y)
  });

  it("draws heavier bodies bigger, within limits", () => {
    const [heavy, light] = previewBodies(
      draft({ Sun: body(0, 0, 0, 0, 1), Dust: body(5, 0, 0, 0, 1e-9) }),
    );
    expect(heavy.r).toBeGreaterThan(light.r);
    expect(light.r).toBeGreaterThanOrEqual(1);
    expect(heavy.r).toBeLessThanOrEqual(4.5);
  });

  it("points each body's arrow along its velocity, the fastest at a fixed length", () => {
    const [still, fast, slow] = previewBodies(
      draft({
        A: body(0, 0, 0, 0, 1),
        B: body(10, 0, 0, 2, 1),
        C: body(-10, 0, 1, 0, 1),
      }),
    );
    expect([still.vx, still.vy]).toEqual([0, 0]);
    expect(fast.vx).toBeCloseTo(0);
    expect(fast.vy).toBeLessThan(0); // +y velocity points up on screen
    expect(Math.hypot(fast.vx, fast.vy)).toBeCloseTo(12);
    expect(Math.hypot(slow.vx, slow.vy)).toBeCloseTo(6);
    expect(slow.vx).toBeGreaterThan(0);
  });

  it("centres a lone body", () => {
    const [only] = previewBodies(draft({ Solo: body(123, -4, 0, 0, 1) }));
    expect([only.x, only.y]).toEqual([PREVIEW_SIZE / 2, PREVIEW_SIZE / 2]);
  });

  it("skips bodies whose fields are not numbers yet, and keeps each one’s colour index", () => {
    const d = draft({
      A: body(0, 0, 0, 0, 1),
      B: body(1, 0, 0, 0, 1),
      C: body(2, 0, 0, 0, 1),
    });
    d.agents[1] = {
      ...d.agents[1],
      position: { ...d.agents[1].position, x: "abc" },
    };
    expect(previewBodies(d).map((b) => [b.name, b.index])).toEqual([
      ["A", 0],
      ["C", 2],
    ]);
  });

  it("is empty when no body can be drawn", () => {
    const d = draft({ A: body(0, 0, 0, 0, 1) });
    d.agents[0] = { ...d.agents[0], mass: "" };
    expect(previewBodies(d)).toEqual([]);
  });

  describe("labels", () => {
    type Box = { x: number; y: number; w: number; h: number };
    // The label's box, from where the SVG text is anchored (font size 3.2, mono ≈ 0.6 em per glyph).
    const box = (b: ReturnType<typeof previewBodies>[number]): Box => {
      const w = b.name.length * 3.2 * 0.6;
      return {
        x: b.labelAnchor === "end" ? b.labelX - w : b.labelX,
        y: b.labelY - 3.2,
        w,
        h: 3.2,
      };
    };
    const overlap = (a: Box, b: Box) =>
      a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

    const inBox = (b: Box) =>
      [b.x, b.y].every(Number.isFinite) &&
      b.x >= 0 &&
      b.x + b.w <= 100 &&
      b.y >= 0;
    // A third body far away sets the scale; the test bodies sit close together, top-left.
    const far = { Far: body(10, -10, 0, 0, 1) };

    it("moves a name that would land on a name already placed", () => {
      // About 1.5 units apart on screen: Bravo's first spot (above-right) is on Alpha's name.
      const [alpha, bravo] = previewBodies(
        draft({
          Alpha: body(0, 0, 0, 0, 1),
          Bravo: body(0.2, 0, 0, 0, 1),
          ...far,
        }),
      ).map(box);
      expect([alpha, bravo].every(inBox)).toBe(true);
      expect(overlap(alpha, bravo)).toBe(false);
    });

    it("moves a name that would cover another body's disc", () => {
      // Bravo sits above-right of Alpha, exactly where Alpha's name would go first.
      const bodies = previewBodies(
        draft({
          Alpha: body(0, 0, 0, 0, 1),
          Bravo: body(0.79, 0.66, 0, 0, 1),
          ...far,
        }),
      );
      const [alpha, bravo] = bodies;
      const disc = {
        x: bravo.x - bravo.r,
        y: bravo.y - bravo.r,
        w: 2 * bravo.r,
        h: 2 * bravo.r,
      };
      expect(inBox(box(alpha))).toBe(true);
      expect(overlap(box(alpha), disc)).toBe(false);
    });

    it("flips a long name to the left when it would run off the right side", () => {
      const name = "AVeryLongBodyNameIndeed";
      const [, long] = previewBodies(
        draft({
          A: body(0, 0, 0, 0, 1),
          [name]: body(7, 0, 0, 0, 1),
          B: body(10, 0, 0, 0, 1),
        }),
      );
      expect(long.labelAnchor).toBe("end");
      expect(inBox(box(long))).toBe(true);
    });

    it("puts a name near the right edge on the left of its dot, inside the box", () => {
      const [, right] = previewBodies(
        draft({ A: body(0, 0, 0, 0, 1), LongName: body(10, 0, 0, 0, 1) }),
      );
      expect(right.labelAnchor).toBe("end");
      expect(box(right).x).toBeGreaterThanOrEqual(0);
    });
  });
});
