/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { createRenderBoth } from './render-both';

// Drawing both boards. Moved out of Dashboard.svelte's startDashboard (#6994).

test('draws the pull requests, then the issues', () => {
  const calls: string[] = [];
  const renderBoth = createRenderBoth(
    () => calls.push('pulls'),
    () => calls.push('issues'),
  );
  expect(calls).toEqual([]);
  renderBoth();
  expect(calls).toEqual(['pulls', 'issues']);
});

test('uses the board made after the function', () => {
  const calls: string[] = [];
  let issues: (() => void) | undefined;
  const renderBoth = createRenderBoth(
    () => calls.push('pulls'),
    () => issues?.(),
  );
  issues = () => calls.push('issues');
  renderBoth();
  expect(calls).toEqual(['pulls', 'issues']);
});
