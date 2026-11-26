// Display rules for run lists (history, sweeps). Pure.

import type { RunStats } from 'api/types';

/** Relative energy drift above this means the integration lost accuracy (a close encounter the
 *  timestep couldn't resolve). Healthy runs of the presets stay several orders of magnitude below. */
export const HIGH_DRIFT = 1e-3;

/** Scientific notation with two significant figures; a dash when the run has no stats yet. */
export function formatDrift(stats: RunStats | null): string {
  if (!stats) return '—';
  const drift = stats.energy_drift_rel;
  return drift === 0 ? '0' : drift.toExponential(1);
}

export const isHighDrift = (stats: RunStats | null): boolean =>
  stats !== null && stats.energy_drift_rel > HIGH_DRIFT;

const SHOWN_BODIES = 3;

export function bodiesLabel(ids: string[]): string {
  const shown = ids.slice(0, SHOWN_BODIES).join(', ');
  const rest = ids.length - SHOWN_BODIES;
  return rest > 0 ? `${shown} +${rest} more` : shown;
}
