import { afterEach, expect, test } from 'vitest';
import {
  dashboardRead,
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';

// In a browser, where `$state` is the real rune and not the unit tests' stand-in.

afterEach(() => resetDashboardRead());

// A large board holds thousands of open items. A proxy around the answer put
// one around each, and every filter read every field through it (#8702).
test('holds the answer as it came, with no proxy around it', () => {
  const data = { firstRefreshDone: true, issues: [{ labels: [] }] };
  settleDashboardRead(data);
  expect(dashboardRead.data).toBe(data);
  expect(dashboardRead.data?.issues?.[0]).toBe(data.issues[0]);
});
