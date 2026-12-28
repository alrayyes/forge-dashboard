import { expect, test } from 'bun:test';
import {
  createForgeNotifications,
  type ForgeNotification,
} from './forge-notifications.js';

const notification = (number: number): ForgeNotification => ({
  forge: 'forgejo',
  fullName: 'demo-org/infra',
  number,
  title: 'Update terraform',
  url: `https://forge.example/demo-org/infra/pulls/${number}`,
  kind: 'mention',
  kinds: ['mention'],
  isPullRequest: true,
  at: '2026-12-20T06:00:00Z',
});

function harness() {
  const waiting: ((res: Response | Error) => void)[] = [];
  const asked: string[] = [];
  const held: number[][] = [];
  const read = createForgeNotifications(
    (list) => held.push(list.map((n) => n.number)),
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

const listed = (...numbers: number[]) =>
  Response.json({
    forgejo: 'on',
    notifications: numbers.map(notification),
  });

test('reads the list and hands it over', async () => {
  const { read, waiting, asked, held } = harness();

  const done = read();
  waiting[0]?.(listed(97, 64));
  await done;

  expect(asked).toEqual(['/api/v1/forge-notifications']);
  expect(held).toEqual([[97, 64]]);
});

test('a reply older than one already handed over is dropped', async () => {
  const { read, waiting, held } = harness();

  const first = read();
  const second = read();
  waiting[1]?.(listed(2));
  await second;
  waiting[0]?.(listed(1));
  await first;

  expect(held).toEqual([[2]]);
});

test('says whether the list could be read at all', async () => {
  const said: boolean[] = [];
  for (const reply of [
    listed(1),
    Response.json({ forgejo: 'off', notifications: [] }),
    Response.json({ forgejo: 'unavailable', notifications: [] }),
    new Response('', { status: 403 }),
  ])
    await createForgeNotifications(
      (_, readable) => said.push(readable),
      async () => reply,
    )();

  expect(said).toEqual([true, false, false, false]);
});

test('a read that fails leaves what was shown', async () => {
  const { read, waiting, held } = harness();

  for (const reply of [
    new Response('', { status: 502 }),
    new Error('offline'),
    Response.json({ forgejo: 'on', notifications: null }),
  ]) {
    const done = read();
    waiting.at(-1)?.(reply);
    await done;
  }

  expect(held).toEqual([]);
});

test('a rejected sign-in takes the lines away', async () => {
  const { read, waiting, held } = harness();

  const first = read();
  waiting[0]?.(listed(97));
  await first;
  const second = read();
  waiting[1]?.(new Response('', { status: 403 }));
  await second;

  expect(held).toEqual([[97], []]);
});
