import { Badge, Box, Button, Callout, Flex, Table, Text } from '@radix-ui/themes';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import StatusBadge from 'components/StatusBadge';
import PageHeader from 'components/ui/PageHeader';
import Panel from 'components/ui/Panel';
import { bodiesLabel, formatDrift, HIGH_DRIFT, isHighDrift } from 'history/format';
import { useRunHistory } from 'hooks/useRunHistory';
import { comparePath, Routes, runPath, sweepPath } from 'routes';

const COMPARED = 2;

/** Ticking a run adds it to the comparison; ticking it again removes it. The other boxes are
 *  disabled once two are ticked. */
const toggle = (chosen: string[], id: string): string[] =>
  chosen.includes(id) ? chosen.filter((c) => c !== id) : [...chosen, id];

/** `/runs`: every run, newest first, with its quality score and a link to its playback. */
export default function HistoryPage() {
  const h = useRunHistory();
  // Kept across pages, so the two runs can be on different pages.
  const [chosen, setChosen] = useState<string[]>([]);

  const page = h.runs ? `${h.runs.length} on this page` : undefined;

  return (
    <Box>
      <PageHeader
        crumbs={['Runs']}
        title="Run history"
        description="Every run, newest first. Tick two to compare them on one clock."
        actions={
          <>
            {chosen.length === COMPARED ? (
              <Button asChild>
                <Link to={comparePath(chosen[0], chosen[1])}>Compare 2 runs</Link>
              </Button>
            ) : (
              <Button disabled>
                Compare {chosen.length} of {COMPARED}
              </Button>
            )}
            <Button variant="soft" color="gray" onClick={h.reload} disabled={h.loading}>
              Refresh
            </Button>
          </>
        }
      />

      {h.error && (
        <Callout.Root color="red" role="alert" mb="3">
          <Callout.Text>Could not load runs: {h.error}</Callout.Text>
          <Button size="1" variant="soft" onClick={h.reload}>
            Retry
          </Button>
        </Callout.Root>
      )}

      {h.runs === null && h.loading && (
        <Text as="p" role="status" className="label">
          Loading runs…
        </Text>
      )}

      {h.runs?.length === 0 && (
        <Panel title="Runs">
          <Text as="p" size="2" m="0">
            No runs yet. <Link to={Routes.BUILDER}>Start a simulation</Link>
          </Text>
        </Panel>
      )}

      {h.runs && h.runs.length > 0 && (
        <Panel title="Runs" meta={page} flush busy={h.loading}>
            <Table.Root size="1" className="run-table">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeaderCell>Run</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell>Status</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell>Bodies</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell>Created</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell justify="end">Iterations</Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell justify="end">
                    <abbr title={`Relative change in total energy; above ${HIGH_DRIFT} is flagged`}>Energy drift</abbr>
                  </Table.ColumnHeaderCell>
                  <Table.ColumnHeaderCell justify="center">Compare</Table.ColumnHeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {h.runs.map((run) => (
                  <Table.Row key={run.id}>
                    <Table.Cell className="mono">
                      <Link to={runPath(run.id)} aria-label={`Open run ${run.id.slice(0, 8)}`}>
                        {run.id.slice(0, 8)}
                      </Link>
                      {run.sweep_id && (
                        <>
                          {' '}
                          <Link
                            to={sweepPath(run.sweep_id)}
                            aria-label={`Open sweep of run ${run.id.slice(0, 8)}`}
                            className="label"
                            style={{ color: 'var(--teal-11)', fontSize: 10 }}
                          >
                            sweep
                          </Link>
                        </>
                      )}
                    </Table.Cell>
                    <Table.Cell>
                      <StatusBadge status={run.status} />
                    </Table.Cell>
                    <Table.Cell title={run.agent_ids.join(', ')}>{bodiesLabel(run.agent_ids)}</Table.Cell>
                    <Table.Cell className="mono">{new Date(run.created_at).toLocaleString()}</Table.Cell>
                    <Table.Cell justify="end" className="mono">
                      {run.iterations.toLocaleString()}
                    </Table.Cell>
                    <Table.Cell justify="end" className="mono">
                      {formatDrift(run.stats)}
                      {isHighDrift(run.stats) && (
                        <Badge color="amber" ml="2">
                          high
                        </Badge>
                      )}
                    </Table.Cell>
                    <Table.Cell justify="center">
                      <input
                        type="checkbox"
                        aria-label={`Compare run ${run.id.slice(0, 8)}`}
                        checked={chosen.includes(run.id)}
                        disabled={!chosen.includes(run.id) && chosen.length >= COMPARED}
                        onChange={() => setChosen((c) => toggle(c, run.id))}
                      />
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
        </Panel>
      )}

      {(h.hasOlder || h.hasNewer) && (
        <Flex gap="2" mt="3" justify="end">
          <Button variant="soft" color="gray" onClick={h.newer} disabled={!h.hasNewer || h.loading}>
            Newer
          </Button>
          <Button variant="soft" color="gray" onClick={h.older} disabled={!h.hasOlder || h.loading}>
            Older
          </Button>
        </Flex>
      )}
    </Box>
  );
}
