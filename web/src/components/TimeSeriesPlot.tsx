import { useMemo } from 'react';
import Plot from 'react-plotly.js';
import { agentColor } from 'playback/colors';
import type { RunBuffer } from 'playback/runBuffer';
import { sampleSteps, times } from 'playback/series';

type Props = {
  title: string;
  yTitle: string;
  buffer: RunBuffer;
  step: number;
  version: number;
  /** One value per agent per sampled step. */
  values: (buffer: RunBuffer, steps: number[]) => number[][];
  /** The x axis: a trailing window ending at the cursor. */
  range: [number, number];
};

/** One line per agent of a quantity over the time window `range`, up to the cursor's step. */
export default function TimeSeriesPlot({
  title,
  yTitle,
  buffer,
  step,
  version,
  values,
  range,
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
      data={data}
      layout={{
        paper_bgcolor: 'rgba(0,0,0,0)',
        plot_bgcolor: 'rgba(0,0,0,0)',
        font: { color: '#ccc' },
        title: { text: title },
        autosize: true,
        showlegend: false,
        margin: { l: 50, r: 10, t: 40, b: 40 },
        uirevision: title,
        xaxis: { title: { text: 't' }, range, gridcolor: '#333' },
        yaxis: { title: { text: yTitle }, gridcolor: '#333' },
      }}
      config={{ displaylogo: false }}
      useResizeHandler
      style={{ width: '100%', height: '260px' }}
    />
  );
}
