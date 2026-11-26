import { Theme } from '@radix-ui/themes';
import '@radix-ui/themes/styles.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import ComparePage from 'pages/ComparePage';
import HistoryPage from 'pages/HistoryPage';
import PlaybackPage from 'pages/PlaybackPage';
import SweepPage from 'pages/SweepPage';
import ScenarioBuilderPage from 'pages/ScenarioBuilderPage';
import { Routes } from 'routes';
import './index.css';
import NotFound from './NotFound';

const router = createBrowserRouter([
  { path: Routes.BUILDER, element: <ScenarioBuilderPage />, errorElement: <NotFound /> },
  { path: Routes.HISTORY, element: <HistoryPage /> },
  { path: Routes.RUN, element: <PlaybackPage /> },
  { path: Routes.COMPARE, element: <ComparePage /> },
  { path: Routes.SWEEP, element: <SweepPage /> },
]);

const root = ReactDOM.createRoot(document.getElementById('root')!);
root.render(
  <React.StrictMode>
    {/* Theme: https://www.radix-ui.com/themes/docs/theme/overview */}
    <Theme appearance="dark" accentColor="iris" grayColor="mauve" radius="small">
      <RouterProvider router={router} />
    </Theme>
  </React.StrictMode>,
);
