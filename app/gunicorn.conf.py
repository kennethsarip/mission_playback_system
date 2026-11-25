"""gunicorn settings for the API (`gunicorn -c gunicorn.conf.py "app:create_app()"`).

gthread workers: every open SSE stream holds one thread (and one Postgres LISTEN connection) for
as long as the browser watches a run, so concurrency comes from threads, not processes. Capacity is
WEB_CONCURRENCY x GUNICORN_THREADS requests at once (default 2 x 16 = 32); keep it well under
Postgres' max_connections (100), which also has to serve the pools and the workers.
"""

import os

bind = f"0.0.0.0:{os.environ.get('PORT', '8000')}"
worker_class = "gthread"
workers = int(os.environ.get("WEB_CONCURRENCY", "2"))
threads = int(os.environ.get("GUNICORN_THREADS", "16"))
# A gthread worker keeps notifying the arbiter while a long stream is open, so this only kills a
# worker that is truly stuck, not one serving a long SSE response.
timeout = 60
graceful_timeout = 20
accesslog = "-"
# No runtime control socket (`gunicornc`): nothing uses it, it's one less management interface,
# and its default path under $HOME doesn't exist in the read-only, home-less container.
control_socket_disable = True
