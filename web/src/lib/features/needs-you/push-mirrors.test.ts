import { expect, test } from 'bun:test';
import {
  createPushMirrors,
  type PushMirror,
  syncPushMirrors,
} from './push-mirrors.js';

const mirror = (host: string): PushMirror => ({
  forge: 'forgejo',
  fullName: 'demo-lab/infra',
  host,
  error: 'Authentication failed.',
  failingSince: '2026-12-20T06:00:00Z',
  mirrors: 1,
});

function harness() {
  const waiting: ((res: Response | Error) => void)[] = [];
  const asked: string[] = [];
  const held: string[][] = [];
  const read = createPushMirrors(
    (mirrors) => held.push(mirrors.map((m) => m.host)),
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
  waiting[0]?.(
    Response.json({ mirrors: [mirror('a.example'), mirror('b.example')] }),
  );
  await done;

  expect(asked).toEqual(['/api/v1/push-mirrors']);
  expect(held).toEqual([['a.example', 'b.example']]);
});

test('a reply older than one already handed over is dropped', async () => {
  const { read, waiting, held } = harness();

  const first = read();
  const second = read();
  waiting[1]?.(Response.json({ mirrors: [mirror('new.example')] }));
  waiting[0]?.(Response.json({ mirrors: [mirror('old.example')] }));
  await Promise.all([first, second]);

  expect(held).toEqual([['new.example']]);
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

test('a sync names the repository and says how it came out', async () => {
  let sent: { url: string; body: unknown } | undefined;

  const got = await syncPushMirrors(
    'forgejo',
    'demo-lab/infra',
    async (url, init) => {
      sent = { url, body: JSON.parse(String(init?.body)) };
      return Response.json({ result: 'stillFailing', error: 'Timed out.' });
    },
  );

  expect(sent).toEqual({
    url: '/api/v1/push-mirrors/sync',
    body: { forge: 'forgejo', fullName: 'demo-lab/infra' },
  });
  expect(got).toEqual({ result: 'stillFailing', error: 'Timed out.' });
});

test.each([
  ['a refusal', async () => new Response('', { status: 502 })],
  [
    'a failed request',
    async () => {
      throw new Error('offline');
    },
  ],
])('%s of a sync is a failed result', async (_, post) => {
  expect(await syncPushMirrors('forgejo', 'demo-lab/infra', post)).toEqual({
    result: 'failed',
  });
});
