import { expect, test } from 'bun:test';
import {
  createSecretAlerts,
  leakedKeyCount,
  type SecretAlert,
  secretsOf,
} from './secret-alerts.js';

const alert = (number: number): SecretAlert => ({
  forge: 'github',
  fullName: 'o/r',
  number,
  secretType: 'A Token',
  validity: 'active',
  createdAt: '2026-12-20T09:00:00Z',
  url: 'https://forge.example/o/r/alerts/1',
});

const reply = (...numbers: number[]) =>
  Response.json({ alerts: numbers.map(alert) });

function harness() {
  const waiting: ((res: Response | Error) => void)[] = [];
  const asked: string[] = [];
  const held: number[][] = [];
  const read = createSecretAlerts(
    (alerts) => held.push(alerts.map((a) => a.number)),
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
  waiting[0]?.(reply(1, 2));
  await done;

  expect(asked).toEqual(['/api/v1/secret-alerts']);
  expect(held).toEqual([[1, 2]]);
});

test('a reply older than one already handed over is dropped', async () => {
  const { read, waiting, held } = harness();

  const first = read();
  const second = read();
  waiting[1]?.(reply(2));
  waiting[0]?.(reply(1));
  await Promise.all([first, second]);

  expect(held).toEqual([[2]]);
});

test.each([
  ['a failed request', new Error('offline')],
  ['a refusal', new Response('', { status: 401 })],
  ['a body that is not the list', Response.json({})],
])('%s keeps what was shown', async (_, res) => {
  const { read, waiting, held } = harness();

  const done = read();
  waiting[0]?.(res);
  await done;

  expect(held).toEqual([]);
});

test('the key lends no count before the page has read its list', () => {
  expect(leakedKeyCount(false, [])).toBeNull();
});

test('the key counts the page list once it has loaded, even when empty', () => {
  expect([
    leakedKeyCount(true, []),
    leakedKeyCount(true, [alert(1), alert(2)]),
  ]).toEqual([0, 2]);
});

test('secretsOf keeps the alerts of one repository on one forge', () => {
  const other = { ...alert(3), fullName: 'o/other' };
  const elsewhere = { ...alert(4), forge: 'forgejo' as const };

  expect(
    secretsOf([alert(1), other, elsewhere, alert(2)], 'github', 'o/r').map(
      (a) => a.number,
    ),
  ).toEqual([1, 2]);
});
