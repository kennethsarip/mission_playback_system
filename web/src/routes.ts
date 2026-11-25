export const Routes = {
  BUILDER: '/',
  HISTORY: '/runs',
  RUN: '/runs/:id',
};

export const runPath = (id: string) => `/runs/${encodeURIComponent(id)}`;
