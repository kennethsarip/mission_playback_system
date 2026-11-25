import { Badge } from '@radix-ui/themes';
import type { RunStatus } from 'api/types';

const STATUS_COLOR: Record<RunStatus, 'gray' | 'blue' | 'green' | 'red' | 'amber'> = {
  queued: 'gray',
  running: 'blue',
  succeeded: 'green',
  failed: 'red',
  cancelled: 'amber',
};

export default function StatusBadge({ status }: { status: RunStatus }) {
  return <Badge color={STATUS_COLOR[status]}>{status}</Badge>;
}
