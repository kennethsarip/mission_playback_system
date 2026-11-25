import { agentColor } from 'playback/colors';
import { THUMB_SIZE } from 'playback/thumbnail';

type Props = { label: string; polylines: string[] };

/** A run's x–y trajectories in miniature, each body in its playback colour. */
export default function SweepThumbnail({ label, polylines }: Props) {
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${THUMB_SIZE} ${THUMB_SIZE}`}
      style={{ width: '100%', aspectRatio: '1', background: 'var(--gray-a2)', borderRadius: 4 }}
    >
      {polylines.map((points, i) => (
        <polyline
          key={i}
          points={points}
          fill="none"
          stroke={agentColor(i)}
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  );
}
