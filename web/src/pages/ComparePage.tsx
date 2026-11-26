import { Box, Callout, Flex, Grid, Text } from '@radix-ui/themes';
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import CompareRunCard from 'components/CompareRunCard';
import PlaybackControls from 'components/PlaybackControls';
import TrajectoryPlot from 'components/TrajectoryPlot';
import PageHeader from 'components/ui/PageHeader';
import Panel from 'components/ui/Panel';
import { useComparePlayback } from 'hooks/useComparePlayback';
import { useThrottled } from 'hooks/useThrottled';
import { Routes } from 'routes';

const REDRAW_MS = 50;
const LABELS = ['A', 'B'] as const;
const LINE_STYLES = ['solid lines', 'dashed lines'] as const;

function CompareView({ a, b }: { a: string; b: string }) {
  const c = useComparePlayback(a, b);
  const stepA = useThrottled(c.steps[0], REDRAW_MS);
  const stepB = useThrottled(c.steps[1], REDRAW_MS);
  const [bufferA, bufferB] = c.runs.map((r) => r.loaded?.buffer ?? null);
  const layers = useMemo(
    () =>
      bufferA && bufferB
        ? [
            { buffer: bufferA, step: stepA, label: 'A' },
            { buffer: bufferB, step: stepB, label: 'B' },
          ]
        : [],
    [bufferA, bufferB, stepA, stepB],
  );

  const missing = c.runs.flatMap((r, i) => (r.loadError ? [{ label: LABELS[i], run: r }] : []));
  if (missing.length) {
    return (
      <Callout.Root color="red" role="alert">
        {missing.map(({ label, run }) => (
          <Callout.Text key={label}>
            {run.loadError?.status === 404
              ? `Run ${label} (${run.runId}) does not exist.`
              : `Could not load run ${label}: ${run.loadError?.message}`}
          </Callout.Text>
        ))}
      </Callout.Root>
    );
  }

  const fetchErrors = c.runs.flatMap((r, i) => (r.fetchError ? [`run ${LABELS[i]}: ${r.fetchError}`] : []));
  return (
    <>
      <Grid columns={{ initial: '1', sm: '2' }} gap="3" mb="3">
        {c.runs.map((source, i) => (
          <CompareRunCard key={LABELS[i]} label={LABELS[i]} lineStyle={LINE_STYLES[i]} source={source} />
        ))}
      </Grid>
      {fetchErrors.length > 0 && (
        <Callout.Root color="amber" mb="3">
          <Callout.Text>Some frames could not be loaded ({fetchErrors.join('; ')}).</Callout.Text>
        </Callout.Root>
      )}
      {layers.length === 0 ? (
        <Text as="p" role="status" className="label">
          Loading runs…
        </Text>
      ) : (
        <Flex direction="column" gap="3">
          <Panel title="Playback" meta="one clock for both runs">
            <PlaybackControls
            state={c.clock.state}
            timeline={c.timeline}
            live={c.live}
            onPlay={c.clock.play}
            onPause={c.clock.pause}
            onSeek={c.clock.seek}
            onSpeed={c.clock.setSpeed}
            onFollowLive={c.clock.setFollowLive}
            />
          </Panel>
          <Panel title="Trajectories" meta="A solid · B dashed" flush>
            <TrajectoryPlot layers={layers} version={c.version} height={560} />
          </Panel>
        </Flex>
      )}
    </>
  );
}

/** `/compare?a=…&b=…`: two runs overlaid on one playback clock. */
export default function ComparePage() {
  const [params] = useSearchParams();
  const a = params.get('a');
  const b = params.get('b');
  return (
    <Box>
      <PageHeader
        crumbs={['Runs', 'Compare']}
        title="Compare runs"
        description="Two runs on one playback clock, matched by simulation time, whatever their step sizes."
      />
      {a && b && a !== b ? (
        <CompareView a={a} b={b} />
      ) : (
        <Panel title="Pick two runs">
          <Text as="p" size="2" m="0">
            Pick two different runs to compare. <Link to={Routes.HISTORY}>Choose them from the run history</Link>
          </Text>
        </Panel>
      )}
    </Box>
  );
}
