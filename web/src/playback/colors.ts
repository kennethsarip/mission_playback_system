// One colour per agent, the same in every chart (Plotly's default colourway, cycled).
const PALETTE = [
  '#636efa', '#ef553b', '#00cc96', '#ab63fa', '#ffa15a',
  '#19d3f3', '#ff6692', '#b6e880', '#ff97ff', '#fecb52',
];

export const agentColor = (index: number) => PALETTE[index % PALETTE.length];
