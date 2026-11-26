import { useMemo } from 'react';
import Plot from 'react-plotly.js';
import { agentColor } from 'playback/colors';
import { PLOT_CONFIG, PLOT_LAYOUT } from './plotTheme';
import type { RunBuffer } from 'playback/runBuffer';
import { cubeRanges, path, sampleSteps, unionBounds } from 'playback/series';

/** One run drawn on the plot. `label` prefixes its legend names when several runs share it. */
export type TrajectoryLayer = { buffer: RunBuffer; step: number; label?: string };
type Props = { layers: TrajectoryLayer[]; version: number; height?: number };

/** Overlaid runs keep each body's colour and differ in line and marker style. */
const LAYER_STYLES = [
  { dash: 'solid', symbol: 'circle' },
  { dash: 'dash', symbol: 'diamond' },
] as const;

/** Each body's path up to the cursor, and a dot where it is at the cursor, for every layer. */
export default function TrajectoryPlot({ layers, version, height = 520 }: Props) {
  const { data, ranges } = useMemo(() => {
    void version; // the buffers are mutable; version says when one changed
    const traces = layers.flatMap(({ buffer, step, label }, layer) => {
      const style = LAYER_STYLES[layer % LAYER_STYLES.length];
      const steps = sampleSteps(buffer, step);
      const now = steps.at(-1);
      const name = (id: string) => (label ? `${label} · ${id}` : id);
      const paths = buffer.agentIds.map((id, i) => ({
        type: 'scatter3d' as const,
        mode: 'lines' as const,
        name: name(id),
        legendgroup: name(id),
        line: { color: agentColor(i), width: 3, dash: style.dash },
        ...path(buffer.series[i], steps),
      }));
      const dots = buffer.agentIds.map((id, i) => ({
        type: 'scatter3d' as const,
        mode: 'markers' as const,
        name: name(id),
        legendgroup: name(id),
        showlegend: false,
        marker: { color: agentColor(i), size: 5, symbol: style.symbol },
        ...path(buffer.series[i], now === undefined ? [] : [now]),
      }));
      return [...paths, ...dots];
    });
    return { data: traces, ranges: cubeRanges(unionBounds(layers.map((l) => l.buffer.bounds))) };
  }, [layers, version]);

  const axis = (title: string, range?: [number, number]) => ({
    title: { text: title },
    range,
    autorange: range ? false : true,
    gridcolor: '#1d232a',
    zerolinecolor: '#2a323b',
    backgroundcolor: 'rgba(0,0,0,0)',
    showbackground: false,
    tickfont: { family: 'IBM Plex Mono, monospace', size: 9 },
  });
  return (
    <Plot
      data={data}
      divId="trajectories"
      layout={{
        ...PLOT_LAYOUT,
        margin: { l: 0, r: 0, t: 30, b: 0 },
        // A row above the 3D scene, so it never covers the axes.
        legend: { orientation: 'h', x: 0.01, y: 1, yanchor: 'bottom', bgcolor: 'rgba(0,0,0,0)', font: { size: 11 } },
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
      config={{ ...PLOT_CONFIG, scrollZoom: true }}
      useResizeHandler
      style={{ width: '100%', height }}
    />
  );
}
