import { expect, test } from 'bun:test';
import {
  type AccessChange,
  answerAccessChange,
  createAccessChanges,
} from './access-changes.js';

const change = (id: string): AccessChange => ({
  id,
  forge: 'github',
  fullName: 'o/r',
  kind: 'deployKey',
  subject: 'build-server',
  canWrite: true,
  at: '2026-12-21T09:00:00Z',
  url: 'https://forge.example/o/r/settings/keys',
});

function harness() {
  const waiting: ((res: Response | Error) => void)[] = [];
  const asked: string[] = [];
  const held: string[][] = [];
  const read = createAccessChanges(
    (changes) => held.push(changes.map((c) => c.id)),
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
  waiting[0]?.(Response.json({ changes: [change('a'), change('b')] }));
  await done;

  expect(asked).toEqual(['/api/v1/access-changes']);
  expect(held).toEqual([['a', 'b']]);
});

test('a hidden change is not handed over', async () => {
  const { read, waiting, held } = harness();

  const done = read();
  waiting[0]?.(
    Response.json({
      changes: [{ ...change('a'), hidden: true }, change('b')],
    }),
  );
  await done;

  expect(held).toEqual([['b']]);
});

test('a reply older than one already handed over is dropped', async () => {
  const { read, waiting, held } = harness();

  const first = read();
  const second = read();
  waiting[1]?.(Response.json({ changes: [change('new')] }));
  waiting[0]?.(Response.json({ changes: [change('old')] }));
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

test('dismiss and restore post to the change, and say whether it was kept', async () => {
  const posted: [string, string | undefined][] = [];
  const post = async (url: string, init?: RequestInit) => {
    posted.push([url, init?.method]);
    return new Response(null, { status: 204 });
  };

  expect(await answerAccessChange('abc', 'dismiss', post)).toBe(true);
  expect(await answerAccessChange('abc', 'restore', post)).toBe(true);

  expect(posted).toEqual([
    ['/api/v1/access-changes/abc/dismiss', 'POST'],
    ['/api/v1/access-changes/abc/restore', 'POST'],
  ]);
});

test('a refused or failed answer is not kept', async () => {
  expect(
    await answerAccessChange(
      'a',
      'dismiss',
      async () => new Response('', { status: 404 }),
    ),
  ).toBe(false);
  expect(
    await answerAccessChange('a', 'dismiss', async () => {
      throw new Error('offline');
    }),
  ).toBe(false);
});
