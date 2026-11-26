import { Box, Button, Callout, Flex, Grid, Heading, Text } from '@radix-ui/themes';
import { Link, useParams } from 'react-router-dom';
import { FINISHED } from 'api/types';
import StatPlot from 'components/StatPlot';
import SweepRunCard from 'components/SweepRunCard';
import { useSweep } from 'hooks/useSweep';
import { comparePath, Routes } from 'routes';

/** `agents.Moon.velocity.y` → ['Moon', 'velocity.y']. */
const splitParam = (path: string): [string, string] => {
  const [, agent = '', ...field] = path.split('.');
  return [agent, field.join('.')];
};

/** `/sweeps/:id`: a sweep's runs, value by value, filling in live, and its stats vs the value. */
export default function SweepPage() {
  const sweepId = useParams().id ?? '';
  const { sweep, loadError, thumbs, thumbError } = useSweep(sweepId);

  if (loadError) {
    return (
      <Box p="5">
        <Callout.Root color="red" role="alert">
          <Callout.Text>
            {loadError.status === 404 ? 'This sweep does not exist.' : `Could not load the sweep: ${loadError.message}`}
          </Callout.Text>
        </Callout.Root>
        <Link to={Routes.HISTORY}>Run history</Link>
      </Box>
    );
  }
  if (!sweep) {
    return (
      <Box p="5" role="status">
        Loading sweep…
      </Box>
    );
  }

  const [agent, field] = splitParam(sweep.param_path);
  const done = sweep.runs.filter((r) => FINISHED.has(r.status)).length;
  const withStats = sweep.runs.flatMap((run, i) => (run.stats ? [{ value: sweep.values[i], stats: run.stats }] : []));
  const withApproach = withStats.flatMap(({ value, stats }) =>
    stats.closest_approach ? [{ value, distance: stats.closest_approach.distance }] : [],
  );
  const [first, last] = [sweep.runs[0], sweep.runs.at(-1)];

  return (
    <Box p="5" style={{ maxWidth: 1300, margin: '0 auto' }}>
      <Flex justify="between" align="center" mb="3" wrap="wrap" gap="3">
        <Heading as="h1" size="6">
          Sweep of {agent} {field}
        </Heading>
        <Flex gap="3" align="center">
          {first && last && (
            <Button asChild variant="soft">
              <Link to={comparePath(first.id, last.id)}>Compare extremes</Link>
            </Button>
          )}
          <Link to={Routes.HISTORY}>Run history</Link>
          <Link to={Routes.BUILDER}>New simulation</Link>
        </Flex>
      </Flex>
      <Text as="p" mb="3" role="status" aria-live="polite">
        {done} of {sweep.runs.length} runs finished
      </Text>
      {thumbError && (
        <Callout.Root color="amber" mb="3">
          <Callout.Text>Some thumbnails could not be loaded ({thumbError}).</Callout.Text>
        </Callout.Root>
      )}

      <Grid columns={{ initial: '2', sm: '3', md: '5' }} gap="3" mb="4">
        {sweep.runs.map((run, i) => (
          <SweepRunCard
            key={run.id}
            agent={agent}
            field={field}
            value={sweep.values[i]}
            run={run}
            polylines={thumbs[run.id]}
          />
        ))}
      </Grid>

      <Grid columns={{ initial: '1', md: '2' }} gap="3">
        <StatPlot
          title="Energy drift"
          xTitle={field}
          yTitle="|ΔE / E₀|"
          x={withStats.map((p) => p.value)}
          y={withStats.map((p) => p.stats.energy_drift_rel)}
          log
        />
        <StatPlot
          title="Closest approach"
          xTitle={field}
          yTitle="distance"
          x={withApproach.map((p) => p.value)}
          y={withApproach.map((p) => p.distance)}
        />
      </Grid>
    </Box>
  );
}
