import { useMemo } from 'react';
import Plot from 'react-plotly.js';
import { agentColor } from 'playback/colors';
import type { RunBuffer } from 'playback/runBuffer';
import { sampleSteps, times } from 'playback/series';
import { PLOT_CONFIG, PLOT_LAYOUT, plotAxis } from './plotTheme';

type Props = {
  /** The chart's DOM id (also how tests find it). */
  id: string;
  yTitle: string;
  buffer: RunBuffer;
  step: number;
  version: number;
  /** One value per agent per sampled step. */
  values: (buffer: RunBuffer, steps: number[]) => number[][];
  /** The x axis: a trailing window ending at the cursor. */
  range: [number, number];
  height?: number;
};

/** One line per agent of a quantity over the time window `range`, up to the cursor's step. */
export default function TimeSeriesPlot({
  id,
  yTitle,
  buffer,
  step,
  version,
  values,
  range,
  height = 230,
}: Props) {
  const data = useMemo(() => {
    void version;
    const steps = sampleSteps(buffer, step, 800, buffer.locate(range[0]));
    const x = times(buffer, steps);
    const ys = values(buffer, steps);
    return buffer.agentIds.map((id, i) => ({
      type: 'scatter' as const,
      mode: 'lines' as const,
      name: id,
      x,
      y: ys[i],
      line: { color: agentColor(i), width: 2 },
    }));
  }, [buffer, step, version, values, range]);

  return (
    <Plot
      divId={id}
      data={data}
      layout={{
        ...PLOT_LAYOUT,
        showlegend: false,
        margin: { l: 52, r: 12, t: 8, b: 34 },
        uirevision: id,
        xaxis: { ...plotAxis('t'), range },
        yaxis: plotAxis(yTitle),
      }}
      config={PLOT_CONFIG}
      useResizeHandler
      style={{ width: '100%', height }}
    />
  );
}
