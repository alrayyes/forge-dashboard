import { describe, expect, test } from 'bun:test';
import { queuedCancels } from './queued-cancel';

const fresh = () =>
  queuedCancels(
    () => {},
    () => Promise.resolve(),
  );

describe('queuedCancels (#6432)', () => {
  test('a second click while the first is in flight sends nothing', () => {
    const c = fresh();
    expect(c.begin('q1')).toBe(true);
    expect(c.phase('q1')).toBe('requesting');
    expect(c.begin('q1')).toBe(false);
  });

  test('an accepted cancel stays cancelled and cannot be sent again', () => {
    const c = fresh();
    c.begin('q1');
    c.accepted('q1');
    expect(c.phase('q1')).toBe('cancelled');
    expect(c.begin('q1')).toBe(false);
  });

  test('a refused cancel clears, so the button comes back and can retry', () => {
    const c = fresh();
    c.begin('q1');
    c.failed('q1');
    expect(c.phase('q1')).toBeUndefined();
    expect(c.begin('q1')).toBe(true);
  });

  test('a snapshot that still lists the action keeps it cancelled', () => {
    const c = fresh();
    c.begin('q1');
    c.accepted('q1');
    c.settle(['q1']);
    expect(c.phase('q1')).toBe('cancelled');
    c.settle([]);
    expect(c.phase('q1')).toBeUndefined();
  });

  test('a snapshot does not drop a cancel still in flight', () => {
    const c = fresh();
    c.begin('q1');
    c.settle([]);
    expect(c.phase('q1')).toBe('requesting');
  });

  test('run sends one request for two clicks and redraws around it', async () => {
    let sent = 0;
    let redraws = 0;
    const c = queuedCancels(
      () => redraws++,
      () => {
        sent++;
        return Promise.resolve();
      },
    );
    const first = c.run('q1');
    expect(c.phase('q1')).toBe('requesting');
    expect(await c.run('q1')).toBe(false);
    expect(await first).toBe(true);
    expect(sent).toBe(1);
    expect(c.phase('q1')).toBe('cancelled');
    expect(redraws).toBe(2);
  });

  test('run puts the action back when the server refuses', async () => {
    const c = queuedCancels(
      () => {},
      () => Promise.reject(new Error('backend answered 500')),
    );
    const q = { id: 'q1' };
    await expect(c.run('q1')).rejects.toThrow('backend answered 500');
    expect(c.live(q)).toBe(q);
    expect(c.phase('q1')).toBeUndefined();
  });

  test('live hides an accepted cancel and nothing else', () => {
    const c = fresh();
    const q = { id: 'q1' };
    expect(c.live(q)).toBe(q);
    expect(c.live(null)).toBeNull();
    c.begin('q1');
    expect(c.live(q)).toBe(q);
    c.accepted('q1');
    expect(c.live(q)).toBeNull();
  });
});
