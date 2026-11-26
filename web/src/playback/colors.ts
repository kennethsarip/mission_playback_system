// One colour per agent, the same in every chart. Tuned for the near-black panels: bright, distinct
// hues that avoid amber and red, which the UI keeps for warnings and failures.
const PALETTE = [
  '#2dd4bf', '#60a5fa', '#f472b6', '#a78bfa', '#a3e635',
  '#22d3ee', '#e879f9', '#93c5fd', '#5eead4', '#c4b5fd',
];

export const agentColor = (index: number) => PALETTE[index % PALETTE.length];
