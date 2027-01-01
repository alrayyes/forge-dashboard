import { expect, test } from 'bun:test';
import {
  type CodeScanningAlert,
  codeAlertsOf,
  createCodeScanningAlerts,
} from './code-scanning-alerts.js';

const alert = (number: number): CodeScanningAlert => ({
  forge: 'github',
  fullName: 'o/r',
  number,
  rule: 'js/sql-injection',
  severity: 'high',
  createdAt: '2026-12-17T09:00:00Z',
  url: 'https://forge.example/o/r/security/code-scanning/1',
});

function harness() {
  const waiting: ((res: Response | Error) => void)[] = [];
  const asked: string[] = [];
  const held: number[][] = [];
  const read = createCodeScanningAlerts(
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
  waiting[0]?.(Response.json({ alerts: [alert(1), alert(2)] }));
  await done;

  expect(asked).toEqual(['/api/v1/code-scanning-alerts']);
  expect(held).toEqual([[1, 2]]);
});

test('a reply older than one already handed over is dropped', async () => {
  const { read, waiting, held } = harness();

  const first = read();
  const second = read();
  waiting[1]?.(Response.json({ alerts: [alert(9)] }));
  waiting[0]?.(Response.json({ alerts: [alert(1)] }));
  await Promise.all([first, second]);

  expect(held).toEqual([[9]]);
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

test('codeAlertsOf keeps the alerts of one repository on one forge', () => {
  const other = { ...alert(3), fullName: 'o/other' };
  const elsewhere = { ...alert(4), forge: 'forgejo' as const };

  expect(
    codeAlertsOf([alert(1), other, elsewhere, alert(2)], 'github', 'o/r').map(
      (a) => a.number,
    ),
  ).toEqual([1, 2]);
});
