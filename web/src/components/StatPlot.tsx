import Plot from 'react-plotly.js';
import { PLOT_CONFIG, PLOT_LAYOUT, plotAxis } from './plotTheme';

type Props = { id: string; xTitle: string; yTitle: string; x: number[]; y: number[]; log?: boolean };

/** One stat of a sweep's runs against the swept parameter. */
export default function StatPlot({ id, xTitle, yTitle, x, y, log = false }: Props) {
  return (
    <Plot
      divId={id}
      data={[
        {
          type: 'scatter',
          mode: 'lines+markers',
          x,
          y,
          line: { color: '#2dd4bf', width: 2 },
          marker: { color: '#2dd4bf', size: 7 },
        },
      ]}
      layout={{
        ...PLOT_LAYOUT,
        showlegend: false,
        margin: { l: 60, r: 16, t: 10, b: 40 },
        xaxis: plotAxis(xTitle),
        yaxis: { ...plotAxis(yTitle), type: log ? 'log' : 'linear', exponentformat: 'e' },
      }}
      config={PLOT_CONFIG}
      useResizeHandler
      style={{ width: '100%', height: '280px' }}
    />
  );
}
