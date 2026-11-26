import { Link } from 'react-router-dom';
import PageHeader from 'components/ui/PageHeader';
import { Routes } from 'routes';

/** Unknown URLs (and router errors) land here, inside the app shell when it's available. */
export default function NotFound() {
  return (
    <div style={{ padding: 24 }}>
      <PageHeader crumbs={['Error']} title="Page not found" description="Did you mistype the URL?" />
      <Link to={Routes.BUILDER}>Start a new simulation</Link>
    </div>
  );
}
