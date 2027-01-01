import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { needsKnowledge } from '#lib/features/filters/index.js';
import { forgeNotices } from '../forge-notices.svelte.js';
import { wireNeeds } from './wire-needs.svelte.js';

// The "Needs you" filter learns the marks from the notification store and the
// lists are recounted when they change (#8877).

const realFetch = window.fetch;
const notice = {
  forge: 'forgejo',
  fullName: 'a/b',
  number: 1,
  kinds: ['mention'],
};
let body: object;
beforeEach(() => {
  body = { forgejo: 'on', notifications: [notice] };
  window.fetch = (async () => Response.json(body)) as unknown as typeof fetch;
});
afterEach(() => {
  forgeNotices.reset();
  window.fetch = realFetch;
});

const read = async () => {
  await forgeNotices.read();
  flushSync();
};
const row = { forge: 'forgejo', repo: 'a/b', number: 1 };

test('recounts when the marks change, not on every read', async () => {
  let recounts = 0;
  const stop = wireNeeds(() => recounts++);
  flushSync();
  expect(needsKnowledge()).toBeUndefined();
  expect(recounts).toBe(0);

  await read();
  expect(needsKnowledge()?.marked(row)).toBe(true);
  expect(needsKnowledge()?.unread).toBe('');
  await read();
  expect(recounts).toBe(1);

  body = { forgejo: 'on', notifications: [] };
  await read();
  expect(needsKnowledge()?.marked(row)).toBe(false);
  expect(recounts).toBe(2);

  body = { forgejo: 'unavailable', notifications: [] };
  await read();
  expect(needsKnowledge()?.unread).toBe(
    'Couldn’t check for mentions, assignments or review requests.',
  );
  expect(recounts).toBe(3);

  stop();
  expect(needsKnowledge()).toBeUndefined();
});

// A list wired after a client navigation finds the store already read. Its
// first draw reads the marks, and a recount before the saved picks are back
// would hold them as not offered.
test('tells what is already read at once, with no recount', async () => {
  await forgeNotices.read();
  let recounts = 0;
  const stop = wireNeeds(() => recounts++);
  expect(needsKnowledge()?.marked(row)).toBe(true);
  flushSync();
  expect(recounts).toBe(0);
  stop();
});
