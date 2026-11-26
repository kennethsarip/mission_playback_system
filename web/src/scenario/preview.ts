// The builder's live preview: where each body starts (top-down x–y), how heavy it is and which way
// it's heading, as SVG coordinates in a PREVIEW_SIZE square. Pure, so it redraws on every keystroke.

import type { AgentDraft, ScenarioDraft } from './draft';

export const PREVIEW_SIZE = 100;
const MARGIN = 0.12;
const R_MIN = 1;
const R_MAX = 6;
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
};

const num = (text: string) => (text.trim() === '' ? NaN : Number(text));

function parse(agent: AgentDraft) {
  const values = [agent.position.x, agent.position.y, agent.velocity.x, agent.velocity.y, agent.mass].map(num);
  const [x, y, vx, vy, mass] = values;
  return values.every(Number.isFinite) && mass > 0 ? { x, y, vx, vy, mass } : null;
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
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const span = Math.max(maxX - minX, maxY - minY);
  const scale = span > 0 ? (PREVIEW_SIZE * (1 - 2 * MARGIN)) / span : 0;
  const [midX, midY] = [(minX + maxX) / 2, (minY + maxY) / 2];

  // Radius on a log scale of mass: a 1e-9 dust grain and a star both stay visible.
  const logs = parsed.map((p) => Math.log10(p.mass));
  const [lo, hi] = [Math.min(...logs), Math.max(...logs)];
  const radius = (m: number) =>
    hi > lo ? R_MIN + ((Math.log10(m) - lo) / (hi - lo)) * (R_MAX - R_MIN) : (R_MIN + R_MAX) / 2;

  const fastest = Math.max(...parsed.map((p) => Math.hypot(p.vx, p.vy)));
  const arrow = fastest > 0 ? ARROW / fastest : 0;

  const half = PREVIEW_SIZE / 2;
  return parsed.map(({ agent, index, x, y, vx, vy, mass }) => ({
    key: agent.key,
    name: agent.name,
    index,
    x: half + (x - midX) * scale,
    y: half - (y - midY) * scale,
    r: radius(mass),
    vx: vx * arrow,
    vy: 0 - vy * arrow, // not -vy * arrow: that is -0 for a body at rest
  }));
}
