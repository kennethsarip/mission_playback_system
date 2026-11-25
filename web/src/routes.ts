export const Routes = {
  BUILDER: '/',
  HISTORY: '/runs',
  RUN: '/runs/:id',
  COMPARE: '/compare',
};

export const runPath = (id: string) => `/runs/${encodeURIComponent(id)}`;

export const comparePath = (a: string, b: string) => `/compare?${new URLSearchParams({ a, b }).toString()}`;
