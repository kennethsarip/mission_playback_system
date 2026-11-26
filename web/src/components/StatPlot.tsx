import Plot from 'react-plotly.js';

type Props = { title: string; xTitle: string; yTitle: string; x: number[]; y: number[]; log?: boolean };

const DARK = { paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)', font: { color: '#ccc' } };

/** One stat of a sweep's runs against the swept parameter. */
export default function StatPlot({ title, xTitle, yTitle, x, y, log = false }: Props) {
  return (
    <Plot
      data={[{ type: 'scatter', mode: 'lines+markers', x, y, name: title }]}
      layout={{
        ...DARK,
        title: { text: title },
        autosize: true,
        margin: { l: 60, r: 20, t: 40, b: 50 },
        xaxis: { title: { text: xTitle } },
        yaxis: { title: { text: yTitle }, type: log ? 'log' : 'linear', exponentformat: 'e' },
      }}
      config={{ displaylogo: false }}
      useResizeHandler
      style={{ width: '100%', height: '300px' }}
    />
  );
}
