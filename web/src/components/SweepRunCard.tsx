import { Card, Flex, Text } from '@radix-ui/themes';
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
    <Card asChild>
      <section aria-label={`${agent} ${field} = ${value}`}>
        <Flex direction="column" gap="2">
          <Flex justify="between" align="center" gap="2">
            <Text size="2" weight="bold" style={{ fontVariantNumeric: 'tabular-nums' }}>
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
            <Text size="1" color="gray">
              drift {formatDrift(run.stats)}
            </Text>
            <Link to={runPath(run.id)}>Open run</Link>
          </Flex>
        </Flex>
      </section>
    </Card>
  );
}
