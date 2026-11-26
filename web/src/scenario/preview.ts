// The builder's live preview: where each body starts (top-down x–y), how heavy it is and which way
// it's heading, as SVG coordinates in a PREVIEW_SIZE square. Pure, so it redraws on every keystroke.

import type { AgentDraft, ScenarioDraft } from "./draft";

export const PREVIEW_SIZE = 100;
const MARGIN = 0.12;
const R_MIN = 1;
const R_MAX = 4.5;
/** The fastest body's arrow length; the others scale with their speed. */
const ARROW = 12;

export type PreviewBody = {
  key: number;
  name: string;
  /** Position in the draft: the body's colour, the same as in playback. */
  index: number;
  x: number;
  y: number;
  r: number;
  /** The velocity arrow's offset from (x, y), in SVG units. */
  vx: number;
  vy: number;
  /** Where the name goes: the SVG text's anchor point and alignment. */
  labelX: number;
  labelY: number;
  labelAnchor: "start" | "end";
};

/** The name's font size in SVG units; a monospace glyph is about 0.6 of it wide. */
export const LABEL_SIZE = 3.2;
const GLYPH = LABEL_SIZE * 0.6;
const GAP = 1.5;

type Box = { x: number; y: number; w: number; h: number };
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Each name goes in the first of four spots around its dot (right or left, above or below; left
 * first near the right edge) that stays inside the box and clears every disc and every name placed
 * before it. Crowded starts (a planet next to its star) stay readable.
 */
function placeLabels(
  bodies: Omit<PreviewBody, "labelX" | "labelY" | "labelAnchor">[],
): PreviewBody[] {
  const discs: Box[] = bodies.map((b) => ({
    x: b.x - b.r,
    y: b.y - b.r,
    w: 2 * b.r,
    h: 2 * b.r,
  }));
  const taken: Box[] = [];
  return bodies.map((b, i) => {
    const w = b.name.length * GLYPH;
    const right = {
      x: b.x + b.r + GAP,
      anchor: "start" as const,
      left: b.x + b.r + GAP,
    };
    const left = {
      x: b.x - b.r - GAP,
      anchor: "end" as const,
      left: b.x - b.r - GAP - w,
    };
    const sides = b.x > PREVIEW_SIZE * 0.7 ? [left, right] : [right, left];
    const candidates = sides.flatMap((side) =>
      [b.y - b.r - 0.5, b.y + b.r + LABEL_SIZE].map((y) => ({
        ...side,
        y,
        box: { x: side.left, y: y - LABEL_SIZE, w, h: LABEL_SIZE },
      })),
    );
    // Only the sides can run out of room: MARGIN always leaves space above and below.
    const fits = (c: (typeof candidates)[number]) =>
      c.box.x >= 0 &&
      c.box.x + c.box.w <= PREVIEW_SIZE &&
      !taken.some((t) => overlaps(t, c.box)) &&
      !discs.some((d, j) => j !== i && overlaps(d, c.box));
    const chosen = candidates.find(fits) ?? candidates[0];
    taken.push(chosen.box);
    return {
      ...b,
      labelX: chosen.x,
      labelY: chosen.y,
      labelAnchor: chosen.anchor,
    };
  });
}

const num = (text: string) => (text.trim() === "" ? NaN : Number(text));

function parse(agent: AgentDraft) {
  const values = [
    agent.position.x,
    agent.position.y,
    agent.velocity.x,
    agent.velocity.y,
    agent.mass,
  ].map(num);
  const [x, y, vx, vy, mass] = values;
  return values.every(Number.isFinite) && mass > 0
    ? { x, y, vx, vy, mass }
    : null;
}

/** Every body that can be drawn yet (all its fields parse, mass > 0), fitted to one scale. */
export function previewBodies(draft: ScenarioDraft): PreviewBody[] {
  const parsed = draft.agents.flatMap((agent, index) => {
    const p = parse(agent);
    return p ? [{ agent, index, ...p }] : [];
  });
  if (!parsed.length) return [];

  const xs = parsed.map((p) => p.x);
  const ys = parsed.map((p) => p.y);
  const [minX, maxX, minY, maxY] = [
    Math.min(...xs),
    Math.max(...xs),
    Math.min(...ys),
    Math.max(...ys),
  ];
  const span = Math.max(maxX - minX, maxY - minY);
  const scale = span > 0 ? (PREVIEW_SIZE * (1 - 2 * MARGIN)) / span : 0;
  const [midX, midY] = [(minX + maxX) / 2, (minY + maxY) / 2];

  // Radius on a log scale of mass: a 1e-9 dust grain and a star both stay visible.
  const logs = parsed.map((p) => Math.log10(p.mass));
  const [lo, hi] = [Math.min(...logs), Math.max(...logs)];
  const radius = (m: number) =>
    hi > lo
      ? R_MIN + ((Math.log10(m) - lo) / (hi - lo)) * (R_MAX - R_MIN)
      : (R_MIN + R_MAX) / 2;

  const fastest = Math.max(...parsed.map((p) => Math.hypot(p.vx, p.vy)));
  const arrow = fastest > 0 ? ARROW / fastest : 0;

  const half = PREVIEW_SIZE / 2;
  const placed = parsed.map(({ agent, index, x, y, vx, vy, mass }) => ({
    key: agent.key,
    name: agent.name,
    index,
    x: half + (x - midX) * scale,
    y: half - (y - midY) * scale,
    r: radius(mass),
    vx: vx * arrow,
    vy: 0 - vy * arrow, // not -vy * arrow: that is -0 for a body at rest
  }));
  return placeLabels(placed);
}
