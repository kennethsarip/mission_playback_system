import { Box, Button, Callout, Grid, Text, VisuallyHidden } from '@radix-ui/themes';
import { Link, useParams } from 'react-router-dom';
import { FINISHED } from 'api/types';
import StatPlot from 'components/StatPlot';
import SweepRunCard from 'components/SweepRunCard';
import PageHeader from 'components/ui/PageHeader';
import Panel from 'components/ui/Panel';
import StatStrip from 'components/ui/StatStrip';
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
      <Box>
        <PageHeader crumbs={['Sweeps', sweepId.slice(0, 8)]} title="Sweep unavailable" />
        <Callout.Root color="red" role="alert" mb="3">
          <Callout.Text>
            {loadError.status === 404 ? 'This sweep does not exist.' : `Could not load the sweep: ${loadError.message}`}
          </Callout.Text>
        </Callout.Root>
        <Link to={Routes.HISTORY}>Back to the run history</Link>
      </Box>
    );
  }
  if (!sweep) {
    return (
      <Text as="p" role="status" className="label">
        Loading sweep…
      </Text>
    );
  }

  const [agent, field] = splitParam(sweep.param_path);
  const done = sweep.runs.filter((r) => FINISHED.has(r.status)).length;
  const failed = sweep.runs.filter((r) => r.status === 'failed').length;
  const withStats = sweep.runs.flatMap((run, i) => (run.stats ? [{ value: sweep.values[i], stats: run.stats }] : []));
  const withApproach = withStats.flatMap(({ value, stats }) =>
    stats.closest_approach ? [{ value, distance: stats.closest_approach.distance }] : [],
  );
  const [first, last] = [sweep.runs[0], sweep.runs.at(-1)];
  const drifts = withStats.map((p) => p.stats.energy_drift_rel);

  return (
    <Box>
      <PageHeader
        crumbs={['Sweeps', sweep.id.slice(0, 8)]}
        title={`Sweep of ${agent} ${field}`}
        description={`The same scenario run ${sweep.runs.length} times with ${agent}'s ${field} varied. Each run streams in as a worker finishes it.`}
        actions={
          first &&
          last && (
            <Button asChild variant="soft">
              <Link to={comparePath(first.id, last.id)}>Compare extremes</Link>
            </Button>
          )
        }
      />
      <StatStrip
        stats={[
          {
            label: 'Runs finished',
            value: (
              <>
                {done} / {sweep.runs.length}
                <VisuallyHidden role="status" aria-live="polite">
                  {done} of {sweep.runs.length} runs finished
                </VisuallyHidden>
              </>
            ),
            tone: done < sweep.runs.length ? 'accent' : 'default',
          },
          { label: 'Swept field', value: field },
          { label: 'Values', value: `${sweep.values[0]} … ${sweep.values.at(-1)}` },
          { label: 'Failed', value: failed, tone: failed ? 'danger' : 'default' },
          {
            label: 'Worst drift',
            value: drifts.length ? Math.max(...drifts).toExponential(1) : '—',
          },
        ]}
      />
      {thumbError && (
        <Callout.Root color="amber" mt="3">
          <Callout.Text>Some thumbnails could not be loaded ({thumbError}).</Callout.Text>
        </Callout.Root>
      )}

      <Box mt="3">
        <Panel title="Runs by value" meta="x–y trajectories">
          <Grid columns={{ initial: '2', sm: '3', md: '5' }} gap="3">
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
        </Panel>
      </Box>

      <Grid columns={{ initial: '1', md: '2' }} gap="3" mt="3">
        <Panel title="Energy drift" meta={`|ΔE / E₀| vs ${field} · log`} flush>
          <StatPlot
            id="energy-drift"
            xTitle={field}
            yTitle="|ΔE / E₀|"
            x={withStats.map((p) => p.value)}
            y={withStats.map((p) => p.stats.energy_drift_rel)}
            log
          />
        </Panel>
        <Panel title="Closest approach" meta={`distance vs ${field}`} flush>
          <StatPlot
            id="closest-approach"
            xTitle={field}
            yTitle="distance"
            x={withApproach.map((p) => p.value)}
            y={withApproach.map((p) => p.distance)}
          />
        </Panel>
      </Grid>
    </Box>
  );
}
