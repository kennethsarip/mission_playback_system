export const Routes = {
  BUILDER: '/',
  HISTORY: '/runs',
  RUN: '/runs/:id',
  COMPARE: '/compare',
  SWEEP: '/sweeps/:id',
};

export const runPath = (id: string) => `/runs/${encodeURIComponent(id)}`;

export const comparePath = (a: string, b: string) => `/compare?${new URLSearchParams({ a, b }).toString()}`;
export const sweepPath = (id: string) => `/sweeps/${encodeURIComponent(id)}`;
