import { expect, test } from 'bun:test';
import { createStallGuard } from './stalled-navigation';

test('names the page being opened until the move finishes', () => {
  const guard = createStallGuard({ ms: 20, load: () => {} });
  expect(guard.pending).toBeNull();
  guard.start('/releases', '/releases.html');
  expect(guard.pending).toBe('/releases');
  guard.finish();
  expect(guard.pending).toBeNull();
});

test('a move that finishes in time is not reloaded', async () => {
  const loaded: string[] = [];
  const guard = createStallGuard({ ms: 20, load: (h) => loaded.push(h) });
  guard.start('/releases', '/releases.html');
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

test('a move the page cancelled is not reloaded', async () => {
  const loaded: string[] = [];
  const guard = createStallGuard({
    ms: 20,
    waiting: () => false,
    load: (h) => loaded.push(h),
  });
  guard.start('/', '/');
  await Bun.sleep(40);
  expect(loaded).toEqual([]);
});
