import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import { Theme } from '@radix-ui/themes';
import '@radix-ui/themes/styles.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import AppShell from 'components/AppShell';
import ComparePage from 'pages/ComparePage';
import HistoryPage from 'pages/HistoryPage';
import PlaybackPage from 'pages/PlaybackPage';
import ScenarioBuilderPage from 'pages/ScenarioBuilderPage';
import SweepPage from 'pages/SweepPage';
import { Routes } from 'routes';
import './index.css';
import NotFound from './NotFound';

const router = createBrowserRouter([
  {
    element: <AppShell />,
    errorElement: <NotFound />,
    children: [
      { path: Routes.BUILDER, element: <ScenarioBuilderPage /> },
      { path: Routes.HISTORY, element: <HistoryPage /> },
      { path: Routes.RUN, element: <PlaybackPage /> },
      { path: Routes.COMPARE, element: <ComparePage /> },
      { path: Routes.SWEEP, element: <SweepPage /> },
      { path: '*', element: <NotFound /> },
    ],
  },
]);

const root = ReactDOM.createRoot(document.getElementById('root')!);
root.render(
  <React.StrictMode>
    {/* Theme: https://www.radix-ui.com/themes/docs/theme/overview */}
    <Theme appearance="dark" accentColor="teal" grayColor="slate" radius="small" scaling="95%">
      <RouterProvider router={router} />
    </Theme>
  </React.StrictMode>,
);
