/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { BackendStatusError } from '../../data/dashboard-read-error';
import type { BannerError } from './error-banner';
import { createUpdatingBanner } from './updating-banner';

// The calm banner's life: what shows it, what it says, and when it goes.

function setup(opts: { done?: boolean; phase?: 'starting' | 'ready' } = {}) {
  const facts = { done: opts.done ?? true, phase: opts.phase };
  let banner: BannerError | null = null;
  const updating = createUpdatingBanner({
    firstRefreshDone: () => facts.done,
    phase: () => facts.phase,
    banner: () => banner,
    setBanner: (b) => {
      banner = b;
    },
    redraw: () => {},
  });
  return { facts, updating, banner: () => banner };
}

test('says nothing while nothing is updating', () => {
  const t = setup();
  t.updating.sync();
  expect(t.banner()).toBeNull();
  expect(t.updating.on).toBe(false);
});

test('says Restarting for the server event, and clears with it', () => {
  const t = setup();
  t.updating.restarting(true);
  expect(t.banner()?.message).toBe('Restarting. Back in a moment.');
  expect(t.banner()?.calm).toBe(true);
  t.updating.restarting(false);
  expect(t.banner()).toBeNull();
});

test('says Starting up while the status says starting, and changes its word', () => {
  const t = setup({ phase: 'starting' });
  t.updating.sync();
  expect(t.banner()?.message).toBe('Starting up. Back in a moment.');
  t.updating.restarting(true);
  expect(t.banner()?.message).toBe('Restarting. Back in a moment.');
});

test('does not draw the same words twice', () => {
  const t = setup({ phase: 'starting' });
  t.updating.sync();
  const first = t.banner();
  t.updating.sync();
  expect(t.banner()).toBe(first);
});

test('a failed read says Updating with Retry, until a read works', () => {
  const t = setup();
  const retry = () => {};
  const step = t.updating.readFailed(new BackendStatusError(503), false, retry);
  expect(step.restart && !step.gaveUp).toBe(true);
  expect(t.banner()?.message).toBe('Updating. Back in a moment.');
  expect(t.banner()?.onretry).toBe(retry);
  expect(t.updating.showing()).toBe(true);
  t.updating.readWorked();
  expect(t.banner()).toBeNull();
});

test('another banner is not its to clear', () => {
  const t = setup();
  t.updating.restarting(true);
  t.updating.restarting(false);
  expect(t.updating.showing()).toBe(false);
});
