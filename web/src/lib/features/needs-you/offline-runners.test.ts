import { expect, test } from 'bun:test';
import { createOfflineRunners, type OfflineRunner } from './offline-runners.js';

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
