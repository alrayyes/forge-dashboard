import { afterEach, expect, test } from 'bun:test';
import {
  createOfflineRunners,
  type OfflineRunner,
  pollWhileVisible,
} from './offline-runners.js';

const runner = (id: string): OfflineRunner => ({
  forge: 'github',
  fullName: 'o/r',
  name: id,
  noRunnerOnline: true,
  offlineSince: '2026-12-21T06:00:00Z',
  url: 'https://forge.example/o/r/settings/actions/runners',
});

function harness() {
  const waiting: ((res: Response | Error) => void)[] = [];
  const asked: string[] = [];
  const held: string[][] = [];
  const read = createOfflineRunners(
    (runners) => held.push(runners.map((r) => r.name)),
    (url) => {
      asked.push(url);
      return new Promise((resolve, reject) => {
        waiting.push((res) =>
          res instanceof Error ? reject(res) : resolve(res),
        );
      });
    },
  );
  return { read, waiting, asked, held };
}

test('reads the list and hands it over', async () => {
  const { read, waiting, asked, held } = harness();

  const done = read();
  waiting[0]?.(Response.json({ runners: [runner('a'), runner('b')] }));
  await done;

  expect(asked).toEqual(['/api/v1/offline-runners']);
  expect(held).toEqual([['a', 'b']]);
});

test('a reply older than one already handed over is dropped', async () => {
  const { read, waiting, held } = harness();

  const first = read();
  const second = read();
  waiting[1]?.(Response.json({ runners: [runner('new')] }));
  waiting[0]?.(Response.json({ runners: [runner('old')] }));
  await Promise.all([first, second]);

  expect(held).toEqual([['new']]);
});

test.each([
  ['a failed request', new Error('offline')],
  ['a refusal', new Response('', { status: 403 })],
  ['a body that is not the list', Response.json({})],
])('%s keeps what was shown', async (_, res) => {
  const { read, waiting, held } = harness();

  const done = read();
  waiting[0]?.(res);
  await done;

  expect(held).toEqual([]);
});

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
