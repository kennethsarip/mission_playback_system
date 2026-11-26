import { Text } from '@radix-ui/themes';
import { Link, matchPath, NavLink, Outlet, useLocation } from 'react-router-dom';
import { API_URL } from 'config';
import { Routes } from 'routes';

/** What the page being viewed is, for the sidebar's "Viewing" entry. */
function current(pathname: string, search: string): string | null {
  const run = matchPath(Routes.RUN, pathname);
  if (run?.params.id) return `Run ${run.params.id.slice(0, 8)}`;
  const sweep = matchPath(Routes.SWEEP, pathname);
  if (sweep?.params.id) return `Sweep ${sweep.params.id.slice(0, 8)}`;
  if (matchPath(Routes.COMPARE, pathname) && search) return 'Comparison';
  return null;
}

/** Every page's frame: the product mark and navigation on the left, the page on the right. */
export default function AppShell() {
  const { pathname, search } = useLocation();
  const viewing = current(pathname, search);
  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <aside className="sidebar-col">
        <div className="sidebar">
        <div>
          <Link to={Routes.BUILDER} className="wordmark" aria-label="Sedaro Nano home">
            SEDARO NANO
          </Link>
          <div className="label sidebar-foot" style={{ padding: '4px 8px 0', fontSize: 10 }}>
            Mission Playback
          </div>
        </div>
        <nav aria-label="Main">
          <div className="label sidebar-heading" style={{ padding: '0 8px 6px' }}>
            Simulate
          </div>
          <div className="sidebar-section">
            <NavLink to={Routes.BUILDER} end className="nav-link">
              New simulation
            </NavLink>
            <NavLink to={Routes.HISTORY} end className="nav-link">
              Run history
            </NavLink>
          </div>
        </nav>
        {viewing && (
          <div>
            <div className="label sidebar-heading" style={{ padding: '0 8px 6px' }}>
              Viewing
            </div>
            <div className="sidebar-section">
              <span className="nav-link active mono" aria-current="page" style={{ fontSize: 13 }}>
                {viewing}
              </span>
            </div>
          </div>
        )}
        <div className="sidebar-foot" style={{ marginTop: 'auto', padding: '0 8px' }}>
          <div className="label">API</div>
          <Text as="div" size="1" className="mono" style={{ color: 'var(--text-faint)' }}>
            {API_URL.replace(/^https?:\/\//, '')}
          </Text>
        </div>
        </div>
      </aside>
      <main id="main" className="main" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}
