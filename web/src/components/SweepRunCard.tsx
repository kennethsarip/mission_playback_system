import { Flex, Text } from '@radix-ui/themes';
import { Link } from 'react-router-dom';
import type { RunSummary } from 'api/types';
import { formatDrift } from 'history/format';
import { runPath } from 'routes';
import StatusBadge from './StatusBadge';
import SweepThumbnail from './SweepThumbnail';

type Props = { agent: string; field: string; value: number; run: RunSummary; polylines?: string[] };

/** One value of a sweep: its run's status, a thumbnail once it has finished, and its drift. */
export default function SweepRunCard({ agent, field, value, run, polylines }: Props) {
  return (
    <section aria-label={`${agent} ${field} = ${value}`} className="panel" style={{ padding: 10 }}>
        <Flex direction="column" gap="2">
          <Flex justify="between" align="center" gap="2">
            <Text size="2" className="mono">
              {value}
            </Text>
            <StatusBadge status={run.status} />
          </Flex>
          {polylines ? (
            <SweepThumbnail label={`Trajectories at ${field} = ${value}`} polylines={polylines} />
          ) : (
            <div style={{ width: '100%', aspectRatio: '1', background: 'var(--gray-a2)', borderRadius: 4 }} />
          )}
          <Flex justify="between" align="center">
            <Text size="1" className="mono" style={{ color: 'var(--text-dim)' }}>
              drift {formatDrift(run.stats)}
            </Text>
            <Link to={runPath(run.id)} className="label" style={{ color: 'var(--teal-11)', fontSize: 10 }}>
              Open run
            </Link>
          </Flex>
        </Flex>
    </section>
  );
}
