// One look for every Plotly chart: transparent on the panel, Plex fonts, thin dark gridlines.

export const PLOT_FONT = { family: 'IBM Plex Sans, system-ui, sans-serif', color: '#8a95a3', size: 11 };
const GRID = '#1d232a';

export const PLOT_LAYOUT = {
  paper_bgcolor: 'rgba(0,0,0,0)',
  plot_bgcolor: 'rgba(0,0,0,0)',
  font: PLOT_FONT,
  autosize: true,
  hoverlabel: { font: { family: 'IBM Plex Mono, monospace', size: 11 } },
} as const;

/** A 2D axis: thin grid, no zero line, monospace tick labels. */
export const plotAxis = (title: string) => ({
  title: { text: title, font: { size: 11 } },
  gridcolor: GRID,
  linecolor: GRID,
  zeroline: false,
  tickfont: { family: 'IBM Plex Mono, monospace', size: 10 },
});

export const PLOT_CONFIG = { displaylogo: false, displayModeBar: false as const, responsive: true };
