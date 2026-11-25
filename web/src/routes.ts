export const Routes = {
  BUILDER: '/',
  RUN: '/runs/:id',
};

export const runPath = (id: string) => `/runs/${encodeURIComponent(id)}`;
