/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { createSharedControls } from './shared-controls.js';

// The shared bar's controls following the loaded filters. Moved out of
// Dashboard.svelte's startDashboard (#6994).

function setup() {
  const calls: string[] = [];
  const controls = createSharedControls({
    quickPills: () => calls.push('pills'),
    autoMerge: () => calls.push('autoMerge'),
    refs: () => calls.push('refs'),
    restore: () => calls.push('restore'),
  });
  return { calls, controls };
}

describe('createSharedControls', () => {
  test('syncPills redraws the quick pills, the auto-merge segment and the refs segment', () => {
    const { calls, controls } = setup();
    controls.syncPills();
    expect(calls).toEqual(['pills', 'autoMerge', 'refs']);
  });

  test('syncToState also puts the bar controls back to the loaded filters', () => {
    const { calls, controls } = setup();
    controls.syncToState();
    expect(calls).toEqual(['pills', 'autoMerge', 'refs', 'restore']);
  });

  test('restored is false until the first snapshot restores the controls', () => {
    const { calls, controls } = setup();
    expect(controls.restored()).toBe(false);
    controls.restoreFromSnapshot();
    expect(controls.restored()).toBe(true);
    expect(calls).toEqual(['pills', 'autoMerge', 'refs', 'restore']);
  });

  test('syncToState alone does not count as restored', () => {
    const { controls } = setup();
    controls.syncToState();
    expect(controls.restored()).toBe(false);
  });
});
