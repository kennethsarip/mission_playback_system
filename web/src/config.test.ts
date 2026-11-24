import { afterEach, describe, expect, it, vi } from 'vitest';

async function loadApiUrl(): Promise<string> {
  vi.resetModules(); // config.ts reads the env once, at import time
  return (await import('./config')).API_URL;
}

describe('API_URL', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('uses VITE_API_URL when it is set', async () => {
    vi.stubEnv('VITE_API_URL', 'http://api.example:9000');
    expect(await loadApiUrl()).toBe('http://api.example:9000');
  });

  it('falls back to the local API when VITE_API_URL is unset', async () => {
    vi.stubEnv('VITE_API_URL', undefined);
    expect(await loadApiUrl()).toBe('http://localhost:8000');
  });
});
