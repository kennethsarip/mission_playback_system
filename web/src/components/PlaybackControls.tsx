import { Button, Flex, Text } from '@radix-ui/themes';
import { type ClockState, SPEEDS, type Timeline } from 'playback/clock';

type Props = {
  state: ClockState;
  timeline: Timeline;
  /** The run is still computing: following live makes sense. */
  live: boolean;
  onPlay: () => void;
  onPause: () => void;
  onSeek: (time: number) => void;
  onSpeed: (speed: number) => void;
  onFollowLive: (on: boolean) => void;
};

export const formatTime = (t: number) => (Math.abs(t) >= 1000 ? t.toFixed(0) : t.toPrecision(4));

/** Play/pause, a timeline to scrub, playback speed and follow-live: like a video player. */
export default function PlaybackControls({
  state,
  timeline,
  live,
  onPlay,
  onPause,
  onSeek,
  onSpeed,
  onFollowLive,
}: Props) {
  const { start, frontier } = timeline;
  const span = frontier - start;
  return (
    <Flex gap="4" align="center" wrap="wrap">
      <Button
        onClick={state.playing ? onPause : onPlay}
        aria-label={state.playing ? 'Pause' : 'Play'}
        style={{ width: 88 }}
      >
        <span aria-hidden>{state.playing ? '❚❚' : '▶'}</span>
        {state.playing ? 'Pause' : 'Play'}
      </Button>
      <input
        type="range"
        aria-label="Playback time"
        aria-valuetext={`t = ${formatTime(state.time)} of ${formatTime(frontier)}`}
        min={start}
        max={frontier}
        // Fine enough to land on any of 20 000 steps, coarse enough for arrow keys to move.
        step={span > 0 ? span / 1000 : 1}
        value={state.time}
        disabled={span <= 0}
        onChange={(e) => onSeek(Number(e.target.value))}
        style={{ flex: '1 1 320px' }}
      />
      <Text size="2" className="mono" style={{ minWidth: 150 }}>
        <span className="label" style={{ marginRight: 6 }}>
          t
        </span>
        {formatTime(state.time)} <span style={{ color: 'var(--text-faint)' }}>/ {formatTime(frontier)}</span>
      </Text>
      <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <span className="label">Speed</span>
        <select aria-label="Playback speed" value={state.speed} onChange={(e) => onSpeed(Number(e.target.value))}>
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
      </label>
      <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <input
          type="checkbox"
          checked={state.followLive}
          disabled={!live}
          onChange={(e) => onFollowLive(e.target.checked)}
        />
        <span className="label">Follow live</span>
      </label>
    </Flex>
  );
}
