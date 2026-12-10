import { expect, test } from 'bun:test';
import { createStallGuard } from './stalled-navigation';

const tick = () => Bun.sleep(0);

test('names the page being opened until the move finishes', async () => {
  const guard = createStallGuard({ ms: 20, load: () => {} });
  expect(guard.pending).toBeNull();
  guard.start('/releases', '/releases.html');
  await tick();
  expect(guard.pending).toBe('/releases');
  guard.finish();
  expect(guard.pending).toBeNull();
});

test('a move that finishes in time is not reloaded', async () => {
  const loaded: string[] = [];
  const guard = createStallGuard({ ms: 20, load: (h) => loaded.push(h) });
  guard.start('/releases', '/releases.html');
  await tick();
  guard.finish();
  await Bun.sleep(40);
  expect(loaded).toEqual([]);
});

test('a move that stalls loads the page the plain way', async () => {
  const loaded: string[] = [];
  const guard = createStallGuard({ ms: 20, load: (h) => loaded.push(h) });
  guard.start('/releases', '/releases.html');
  await Bun.sleep(40);
  expect(loaded).toEqual(['/releases.html']);
});

test('a second tap replaces the first', async () => {
  const loaded: string[] = [];
  const guard = createStallGuard({ ms: 30, load: (h) => loaded.push(h) });
  guard.start('/bots', '/bots.html');
  await Bun.sleep(15);
  guard.start('/issues', '/issues.html');
  await Bun.sleep(45);
  expect(loaded).toEqual(['/issues.html']);
});

test('a move a page callback cancelled never lights the tab or reloads', async () => {
  const loaded: string[] = [];
  const changes: (string | null)[] = [];
  let going = true;
  const guard = createStallGuard({
    ms: 20,
    waiting: () => going,
    load: (h) => loaded.push(h),
    onChange: () => changes.push(guard.pending),
  });
  guard.start('/', '/');
  going = false; // the Settings page cancels in its own callback
  await Bun.sleep(40);
  expect(guard.pending).toBeNull();
  expect(changes).not.toContain('/');
  expect(loaded).toEqual([]);
});

test('a move cancelled after it started stops lighting the tab', async () => {
  const loaded: string[] = [];
  let going = true;
  const guard = createStallGuard({
    ms: 20,
    waiting: () => going,
    load: (h) => loaded.push(h),
  });
  guard.start('/', '/');
  await tick();
  expect(guard.pending).toBe('/');
  going = false;
  await Bun.sleep(40);
  expect(guard.pending).toBeNull();
  expect(loaded).toEqual([]);
});
