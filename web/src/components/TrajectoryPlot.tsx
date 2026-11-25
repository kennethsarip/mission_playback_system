import { useMemo } from 'react';
import Plot from 'react-plotly.js';
import { agentColor } from 'playback/colors';
import type { RunBuffer } from 'playback/runBuffer';
import { cubeRanges, path, sampleSteps } from 'playback/series';

type Props = { buffer: RunBuffer; step: number; version: number };

const DARK = { paper_bgcolor: 'rgba(0,0,0,0)', font: { color: '#ccc' } };

/** Each body's path up to the cursor, and a dot where it is at the cursor. */
export default function TrajectoryPlot({ buffer, step, version }: Props) {
  const { data, ranges } = useMemo(() => {
    void version; // the buffer is mutable; version says when it changed
    const steps = sampleSteps(buffer, step);
    const paths = buffer.agentIds.map((id, i) => ({
      type: 'scatter3d' as const,
      mode: 'lines' as const,
      name: id,
      legendgroup: id,
      line: { color: agentColor(i), width: 3 },
      ...path(buffer.series[i], steps),
    }));
    const now = steps.at(-1);
    const dots = buffer.agentIds.map((id, i) => ({
      type: 'scatter3d' as const,
      mode: 'markers' as const,
      name: id,
      legendgroup: id,
      showlegend: false,
      marker: { color: agentColor(i), size: 5 },
      ...path(buffer.series[i], now === undefined ? [] : [now]),
    }));
    return { data: [...paths, ...dots], ranges: cubeRanges(buffer.bounds) };
  }, [buffer, step, version]);

  const axis = (title: string, range?: [number, number]) => ({
    title: { text: title },
    range,
    autorange: range ? false : true,
  });
  return (
    <Plot
      data={data}
      layout={{
        ...DARK,
        title: { text: 'Trajectories' },
        autosize: true,
        margin: { l: 0, r: 0, t: 40, b: 0 },
        // A fixed uirevision keeps the camera where the user turned it as the data updates.
        uirevision: 'trajectory',
        scene: {
          aspectmode: 'cube',
          dragmode: 'turntable',
          xaxis: axis('x', ranges?.[0]),
          yaxis: axis('y', ranges?.[1]),
          zaxis: axis('z', ranges?.[2]),
        },
      }}
      config={{ scrollZoom: true, displaylogo: false }}
      useResizeHandler
      style={{ width: '100%', height: '520px' }}
    />
  );
}
