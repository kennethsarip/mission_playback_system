import { Badge, Box, Button, Callout, Flex, Grid, Heading, Text } from '@radix-ui/themes';
import { useCallback, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from 'api/client';
import { FINISHED, type RunStatus } from 'api/types';
import PlaybackControls from 'components/PlaybackControls';
import TimeSeriesPlot from 'components/TimeSeriesPlot';
import TrajectoryPlot from 'components/TrajectoryPlot';
import { useRunPlayback } from 'hooks/useRunPlayback';
import { useThrottled } from 'hooks/useThrottled';
import type { RunBuffer } from 'playback/runBuffer';
import { distancesFromBarycentre, speeds } from 'playback/series';
import { Routes } from 'routes';

/** Charts redraw at most this often; the clock and the time readout still move every frame. */
const REDRAW_MS = 50;
/** The time-series panels show the last this-many seconds of 1× playback. */
const WINDOW_SECONDS = 10;

const STATUS_COLOR: Record<RunStatus, 'gray' | 'blue' | 'green' | 'red' | 'amber'> = {
  queued: 'gray',
  running: 'blue',
  succeeded: 'green',
  failed: 'red',
  cancelled: 'amber',
};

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

  if (p.loadError) {
    return (
      <Box p="5">
        <Callout.Root color="red" role="alert">
          <Callout.Text>
            {p.loadError.status === 404 ? 'This run does not exist.' : `Could not load the run: ${p.loadError.message}`}
          </Callout.Text>
        </Callout.Root>
        <Link to={Routes.BUILDER}>New simulation</Link>
      </Box>
    );
  }
  if (!p.loaded || !p.status) {
    return (
      <Box p="5" role="status">
        Loading run…
      </Box>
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

  return (
    <Box p="5" style={{ maxWidth: 1300, margin: '0 auto' }}>
      <Flex justify="between" align="center" mb="3" wrap="wrap" gap="3">
        <Heading as="h1" size="6">
          Run {run.id.slice(0, 8)}
        </Heading>
        <Flex gap="3" align="center">
          {live && (
            <Button color="red" variant="soft" onClick={cancel}>
              Cancel run
            </Button>
          )}
          <Link to={Routes.BUILDER}>New simulation</Link>
        </Flex>
      </Flex>

      <Flex gap="3" align="center" mb="3" wrap="wrap">
        {/* Announced to screen readers when it changes; the frame count below is not. */}
        <Text role="status" aria-live="polite">
          Status: <Badge color={STATUS_COLOR[p.status]}>{p.status}</Badge>
        </Text>
        <Text size="2" color="gray">
          {run.agent_ids.length} agents · {buffer.prefix.toLocaleString()} of{' '}
          {buffer.capacity.toLocaleString()} steps received
          {live && !p.stream.connected && ' · reconnecting…'}
        </Text>
      </Flex>

      {p.stream.error && (
        <Callout.Root color="red" mb="3">
          <Callout.Text>The run failed: {p.stream.error}</Callout.Text>
        </Callout.Root>
      )}
      {(p.fetchError || cancelError) && (
        <Callout.Root color="amber" mb="3">
          <Callout.Text>{cancelError ? `Cancel failed: ${cancelError}` : `Some frames could not be loaded (${p.fetchError}).`}</Callout.Text>
        </Callout.Root>
      )}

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

      <TrajectoryPlot buffer={buffer} step={drawStep} version={p.version} />
      <Grid columns={{ initial: '1', md: '2' }} gap="3">
        <TimeSeriesPlot
          title="Speed"
          yTitle="|v|"
          buffer={buffer}
          step={drawStep}
          version={p.version}
          values={speedValues}
          range={window}
        />
        <TimeSeriesPlot
          title="Distance from centre of mass"
          yTitle="r"
          buffer={buffer}
          step={drawStep}
          version={p.version}
          values={distanceValues}
          range={window}
        />
      </Grid>
    </Box>
  );
}
