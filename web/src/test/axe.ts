// Accessibility check for component and page tests (M9.1: no axe violations on the main pages).
import axe from 'axe-core';
import { expect } from 'vitest';

/**
 * Fails with a readable list if axe finds violations in `root`.
 *
 * jsdom can't compute colours, so contrast is skipped here (it is checked against the real pages
 * in a browser). Pages rendered without the app shell have no landmarks of their own, so `region`
 * is skipped for them (pass `{ inShell: true }` to keep it).
 */
export async function expectNoAxeViolations(root: Element, { inShell = false } = {}) {
  const results = await axe.run(root, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: inShell } },
  });
  const found = results.violations.map(
    (v) => `${v.id}: ${v.help} → ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
  );
  expect(found).toEqual([]);
}
