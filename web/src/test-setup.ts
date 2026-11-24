import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Testing Library only auto-unmounts between tests when Vitest globals are enabled; do it explicitly
// so one test's rendered output can never leak into the next.
afterEach(cleanup);
