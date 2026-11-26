import { describe, expect, it } from 'vitest';
import { draftFromScenario, type ScenarioDraft } from './draft';
import { PREVIEW_SIZE, previewBodies } from './preview';

const body = (x: number, y: number, vx: number, vy: number, mass: number) => ({
  position: { x, y, z: 0 },
  velocity: { x: vx, y: vy, z: 0 },
  mass,
});
const draft = (agents: Record<string, ReturnType<typeof body>>): ScenarioDraft => draftFromScenario({ agents });
const inBox = (v: number) => v > 0 && v < PREVIEW_SIZE;

describe('previewBodies', () => {
  it('fits every body into the box on one scale, with y pointing up', () => {
    const [earth, moon] = previewBodies(draft({ Earth: body(0, 0, 0, 0, 1), Moon: body(60, 0, 0, 0.13, 0.0123) }));
    expect([earth.name, moon.name]).toEqual(['Earth', 'Moon']);
    expect([earth.x, moon.x].every(inBox)).toBe(true);
    expect(moon.x).toBeGreaterThan(earth.x);
    expect(moon.y).toBeCloseTo(earth.y); // same y in the data, same height on screen
    const [, up] = previewBodies(draft({ A: body(0, 0, 0, 0, 1), B: body(0, 10, 0, 0, 1) }));
    expect(up.y).toBeLessThan(PREVIEW_SIZE / 2); // +y is drawn higher (smaller SVG y)
  });

  it('draws heavier bodies bigger, within limits', () => {
    const [heavy, light] = previewBodies(draft({ Sun: body(0, 0, 0, 0, 1), Dust: body(5, 0, 0, 0, 1e-9) }));
    expect(heavy.r).toBeGreaterThan(light.r);
    expect(light.r).toBeGreaterThanOrEqual(1);
    expect(heavy.r).toBeLessThanOrEqual(6);
  });

  it("points each body's arrow along its velocity, the fastest at a fixed length", () => {
    const [still, fast, slow] = previewBodies(
      draft({ A: body(0, 0, 0, 0, 1), B: body(10, 0, 0, 2, 1), C: body(-10, 0, 1, 0, 1) }),
    );
    expect([still.vx, still.vy]).toEqual([0, 0]);
    expect(fast.vx).toBeCloseTo(0);
    expect(fast.vy).toBeLessThan(0); // +y velocity points up on screen
    expect(Math.hypot(fast.vx, fast.vy)).toBeCloseTo(12);
    expect(Math.hypot(slow.vx, slow.vy)).toBeCloseTo(6);
    expect(slow.vx).toBeGreaterThan(0);
  });

  it('centres a lone body', () => {
    const [only] = previewBodies(draft({ Solo: body(123, -4, 0, 0, 1) }));
    expect([only.x, only.y]).toEqual([PREVIEW_SIZE / 2, PREVIEW_SIZE / 2]);
  });

  it('skips bodies whose fields are not numbers yet, and keeps each one’s colour index', () => {
    const d = draft({ A: body(0, 0, 0, 0, 1), B: body(1, 0, 0, 0, 1), C: body(2, 0, 0, 0, 1) });
    d.agents[1] = { ...d.agents[1], position: { ...d.agents[1].position, x: 'abc' } };
    expect(previewBodies(d).map((b) => [b.name, b.index])).toEqual([
      ['A', 0],
      ['C', 2],
    ]);
  });

  it('is empty when no body can be drawn', () => {
    const d = draft({ A: body(0, 0, 0, 0, 1) });
    d.agents[0] = { ...d.agents[0], mass: '' };
    expect(previewBodies(d)).toEqual([]);
  });
});
