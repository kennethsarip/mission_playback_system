import { Flex, Text } from '@radix-ui/themes';
import { Link } from 'react-router-dom';
import StatusBadge from 'components/StatusBadge';
import type { RunSource } from 'hooks/useRunPlayback';
import { bodiesLabel, formatDrift } from 'history/format';
import { runPath } from 'routes';

type Props = { label: string; lineStyle: string; source: RunSource };

/** One compared run: which line style is it, its status, bodies and energy drift. */
export default function CompareRunCard({ label, lineStyle, source }: Props) {
  const run = source.loaded?.run;
  return (
    <section aria-label={`Run ${label}`} className="panel" style={{ padding: '12px 14px' }}>
        <Flex direction="column" gap="1">
          <Flex justify="between" align="center" gap="2">
            <Text className="label">
              Run {label} · {lineStyle}
            </Text>
            {source.status && <StatusBadge status={source.status} />}
          </Flex>
          {run ? (
            <>
              <Text size="2">
                <Link to={runPath(run.id)} aria-label={`Open run ${label}: ${run.id.slice(0, 8)}`} className="mono">
                  {run.id.slice(0, 8)}
                </Link>{' '}
                · {bodiesLabel(run.agent_ids)}
              </Text>
              <Text size="2" style={{ color: 'var(--text-dim)' }}>
                Energy drift <span className="mono">{formatDrift(run.stats)}</span>
              </Text>
            </>
          ) : (
            <Text size="2">Loading…</Text>
          )}
          {source.stream.error && (
            <Text size="2" color="red">
              Failed: {source.stream.error}
            </Text>
          )}
        </Flex>
    </section>
  );
}
