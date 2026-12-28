import { afterEach, expect, test } from 'bun:test';
import { pollWhileVisible } from './poll-while-visible.js';

const realDocument = globalThis.document;
afterEach(() => {
  globalThis.document = realDocument;
});

function page(visibilityState: string) {
  const doc = new EventTarget() as EventTarget & { visibilityState: string };
  doc.visibilityState = visibilityState;
  globalThis.document = doc as never;
  return doc;
}

const after = (ms: number) => new Promise((done) => setTimeout(done, ms));

test('asks again while the page is visible, until told to stop', async () => {
  page('visible');
  let reads = 0;
  const stop = pollWhileVisible(() => reads++, { every: 5 });

  await after(40);
  stop();
  const read = reads;
  await after(20);

  expect(read).toBeGreaterThan(1);
  expect(reads).toBe(read);
});

test('asks nothing while the page is hidden, then once it is shown again', async () => {
  const doc = page('hidden');
  let reads = 0;
  const stop = pollWhileVisible(() => reads++, { every: 20 });

  await after(50);
  expect(reads).toBe(0);
  doc.visibilityState = 'visible';
  doc.dispatchEvent(new Event('visibilitychange'));
  stop();

  expect(reads).toBe(1);
});

test('a page that has been left is asked for nothing more', async () => {
  page('visible');
  let reads = 0;
  pollWhileVisible(() => reads++, { every: 5, left: () => true });

  await after(30);

  expect(reads).toBe(0);
});
