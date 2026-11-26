import { useMemo } from 'react';
import { agentColor } from 'playback/colors';
import type { ScenarioDraft } from 'scenario/draft';
import { LABEL_SIZE, PREVIEW_SIZE, previewBodies } from 'scenario/preview';

const GRID = [25, 50, 75];

/** The scenario's starting state from above: each body sized by mass, with its velocity arrow. */
export default function ScenarioPreview({ draft }: { draft: ScenarioDraft }) {
  const bodies = useMemo(() => previewBodies(draft), [draft]);
  return (
    <svg
      role="img"
      aria-label={`Starting positions of ${bodies.length} ${bodies.length === 1 ? 'body' : 'bodies'}, seen from above`}
      viewBox={`0 0 ${PREVIEW_SIZE} ${PREVIEW_SIZE}`}
      style={{ width: '100%', aspectRatio: '1', display: 'block' }}
    >
      <defs>
        <marker id="preview-arrow" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="4" markerHeight="4" orient="auto">
          <path d="M0,0 L6,3 L0,6 z" fill="context-stroke" />
        </marker>
      </defs>
      {GRID.map((g) => (
        <g key={g} stroke="#1d232a" strokeWidth={0.3}>
          <line x1={g} y1={0} x2={g} y2={PREVIEW_SIZE} />
          <line x1={0} y1={g} x2={PREVIEW_SIZE} y2={g} />
        </g>
      ))}
      {/* Largest first, so a small body is never hidden under a big one. */}
      {[...bodies]
        .sort((a, b) => b.r - a.r)
        .map((b) => (
          <g key={b.key}>
            {(b.vx !== 0 || b.vy !== 0) && (
              <line
                x1={b.x}
                y1={b.y}
                x2={b.x + b.vx}
                y2={b.y + b.vy}
                stroke={agentColor(b.index)}
                strokeWidth={0.6}
                markerEnd="url(#preview-arrow)"
                opacity={0.8}
              />
            )}
            <circle cx={b.x} cy={b.y} r={b.r} fill={agentColor(b.index)} fillOpacity={0.9} />
          </g>
        ))}
      {/* Names on top of every disc, outlined in the panel colour so they read over one. */}
      {bodies.map((b) => (
        <text
          key={b.key}
          x={b.labelX}
          y={b.labelY}
          textAnchor={b.labelAnchor}
          fontSize={LABEL_SIZE}
          fill="#a9b3bf"
          stroke="#0e1115"
          strokeWidth={0.8}
          paintOrder="stroke"
          fontFamily="IBM Plex Mono, monospace"
        >
          {b.name}
        </text>
      ))}
      {bodies.length === 0 && (
        <text x={50} y={50} textAnchor="middle" fontSize={4} fill="#7d8895" fontFamily="IBM Plex Mono, monospace">
          fill in a body to see it here
        </text>
      )}
    </svg>
  );
}
