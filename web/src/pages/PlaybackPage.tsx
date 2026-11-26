import { Box, Button, Callout, Text, VisuallyHidden } from '@radix-ui/themes';
import { useCallback, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from 'api/client';
import { FINISHED } from 'api/types';
import PlaybackControls, { formatTime } from 'components/PlaybackControls';
import StatusBadge from 'components/StatusBadge';
import TimeSeriesPlot from 'components/TimeSeriesPlot';
import TrajectoryPlot from 'components/TrajectoryPlot';
import PageHeader from 'components/ui/PageHeader';
import Panel from 'components/ui/Panel';
import StatStrip from 'components/ui/StatStrip';
import { bodiesLabel, formatDrift, isHighDrift } from 'history/format';
import { useRunPlayback } from 'hooks/useRunPlayback';
import { useThrottled } from 'hooks/useThrottled';
import type { RunBuffer } from 'playback/runBuffer';
import { distancesFromBarycentre, speeds } from 'playback/series';
import { Routes } from 'routes';

/** Charts redraw at most this often; the clock and the time readout still move every frame. */
const REDRAW_MS = 50;
/** The time-series panels show the last this-many seconds of 1× playback. */
const WINDOW_SECONDS = 10;

const speedValues = (b: RunBuffer, steps: number[]) => b.series.map((s) => speeds(s, steps));

/** `/runs/:id`: a run's trajectories drawn as its data arrives, under one playback clock. */
export default function PlaybackPage() {
  const runId = useParams().id ?? '';
  const p = useRunPlayback(runId);
  const drawStep = useThrottled(p.step, REDRAW_MS);
  const drawTime = useThrottled(p.clock.state.time, REDRAW_MS);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const masses = p.loaded?.masses;
  const distanceValues = useCallback(
    (b: RunBuffer, steps: number[]) => distancesFromBarycentre(b, masses ?? [], steps),
    [masses],
  );
  const shown = p.loaded?.buffer;
  const layers = useMemo(() => (shown ? [{ buffer: shown, step: drawStep }] : []), [shown, drawStep]);

  if (p.loadError) {
    return (
      <Box>
        <PageHeader crumbs={['Runs', runId.slice(0, 8)]} title="Run unavailable" />
        <Callout.Root color="red" role="alert" mb="3">
          <Callout.Text>
            {p.loadError.status === 404 ? 'This run does not exist.' : `Could not load the run: ${p.loadError.message}`}
          </Callout.Text>
        </Callout.Root>
        <Link to={Routes.HISTORY}>Back to the run history</Link>
      </Box>
    );
  }
  if (!p.loaded || !p.status) {
    return (
      <Text as="p" role="status" className="label">
        Loading run…
      </Text>
    );
  }

  const { run, buffer } = p.loaded;
  const live = !FINISHED.has(p.status);
  const { start, rate } = p.timeline;
  const span = rate * WINDOW_SECONDS;
  const lo = Math.max(start, drawTime - span);
  const window: [number, number] = [lo, Math.max(drawTime, lo + span)];
  const cancel = () => {
    setCancelError(null);
    api.cancelRun(run.id).catch((err: Error) => setCancelError(err.message));
  };
  const closest = run.stats?.closest_approach;

  return (
    <Box>
      <PageHeader
        crumbs={['Runs', run.id.slice(0, 8)]}
        title={`Run ${run.id.slice(0, 8)}`}
        description={
          // Up to three names (32 would fill three lines); the full list on hover.
          <span title={run.agent_ids.join(', ')}>
            {`${bodiesLabel(run.agent_ids)} · ${run.iterations.toLocaleString()} iterations · seed ${run.seed}`}
          </span>
        }
        actions={
          live && (
            <Button color="red" variant="soft" onClick={cancel}>
              Cancel run
            </Button>
          )
        }
      />
      {/* Announced to screen readers when it changes; the strip below is not. */}
      <VisuallyHidden role="status" aria-live="polite">
        Status: {p.status}
      </VisuallyHidden>
      <StatStrip
        stats={[
          { label: 'Status', value: <StatusBadge status={p.status} /> },
          { label: 'Bodies', value: run.agent_ids.length },
          {
            label: 'Steps received',
            value: `${buffer.prefix.toLocaleString()} / ${buffer.capacity.toLocaleString()}`,
            tone: live ? 'accent' : 'default',
          },
          { label: 'Sim time', value: formatTime(p.clock.state.time) },
          {
            label: 'Energy drift',
            value: formatDrift(run.stats),
            tone: isHighDrift(run.stats) ? 'warn' : 'default',
          },
          {
            label: 'Closest approach',
            value: closest ? `${closest.distance.toPrecision(3)} at t ${closest.t === 0 ? '0' : formatTime(closest.t)}` : '—',
          },
        ]}
      />
      {live && !p.stream.connected && (
        <Text as="p" size="1" className="label" mt="2" style={{ color: 'var(--amber-11)' }}>
          Reconnecting to the live stream…
        </Text>
      )}

      {p.stream.error && (
        <Callout.Root color="red" mt="3">
          <Callout.Text>The run failed: {p.stream.error}</Callout.Text>
        </Callout.Root>
      )}
      {(p.fetchError || cancelError) && (
        <Callout.Root color="amber" mt="3">
          <Callout.Text>{cancelError ? `Cancel failed: ${cancelError}` : `Some frames could not be loaded (${p.fetchError}).`}</Callout.Text>
        </Callout.Root>
      )}

      <div className="playback-grid">
        <Panel title="Trajectories" meta="3D · drag to turn" flush className="playback-main">
          <TrajectoryPlot layers={layers} version={p.version} height={500} />
        </Panel>
        <Panel title="Speed" meta="|v| vs t" flush>
          <TimeSeriesPlot
            id="speed"
            yTitle="|v|"
            buffer={buffer}
            step={drawStep}
            version={p.version}
            values={speedValues}
            range={window}
          />
        </Panel>
        <Panel title="Distance from centre of mass" meta="r vs t" flush>
          <TimeSeriesPlot
            id="distance"
            yTitle="r"
            buffer={buffer}
            step={drawStep}
            version={p.version}
            values={distanceValues}
            range={window}
          />
        </Panel>
        <Panel title="Playback" className="playback-controls">
          <PlaybackControls
            state={p.clock.state}
            timeline={p.timeline}
            live={live}
            onPlay={p.clock.play}
            onPause={p.clock.pause}
            onSeek={p.clock.seek}
            onSpeed={p.clock.setSpeed}
            onFollowLive={p.clock.setFollowLive}
          />
        </Panel>
      </div>
    </Box>
  );
}
