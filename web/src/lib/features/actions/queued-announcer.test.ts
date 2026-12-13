/// <reference types="bun" />
import { expect, test } from 'bun:test';
import type { QueuedActionItem } from '#lib/data/wire.js';
import { createQueuedAnnouncer } from './queued-announcer';

const action = (id: string, status: string) =>
  ({ id, status, fullName: 'o/r', number: 1 }) as unknown as QueuedActionItem;

function announcer() {
  const said: string[] = [];
  const sync = createQueuedAnnouncer({
    feedback: { notify: (n) => void said.push(n.announce ?? '') },
    text: (q) => `${q.id} ${q.status}`,
  });
  return { said, sync };
}

test('an outcome that arrives while the page is open is announced once', () => {
  const { said, sync } = announcer();
  sync([action('a', 'queued')]);
  sync([action('a', 'done')]);
  sync([action('a', 'done')]);
  expect(said).toEqual(['o/r#1: a done.']);
});

test('what was already final when the page loaded is not announced', () => {
  const { said, sync } = announcer();
  sync([action('a', 'done')]);
  sync([action('a', 'done')]);
  expect(said).toEqual([]);
});
