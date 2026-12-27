import { expect, test } from 'bun:test';
import {
  createAccessTokens,
  type ExpiringAccessToken,
  expiryWords,
} from './access-tokens.js';

const token = (name: string): ExpiringAccessToken => ({
  forge: 'github',
  organization: 'demo-org',
  name,
  owner: 'demo-user',
  expiresAt: '2026-12-29T12:00:00Z',
  expired: false,
  url: 'https://forge.example/organizations/demo-org/tokens',
});

test('reads the list and hands it over', async () => {
  const asked: string[] = [];
  const held: string[][] = [];
  const read = createAccessTokens(
    (tokens) => held.push(tokens.map((t) => t.name)),
    async (url) => {
      asked.push(url);
      return Response.json({ tokens: [token('a'), token('b')] });
    },
  );

  await read();

  expect(asked).toEqual(['/api/v1/expiring-access-tokens']);
  expect(held).toEqual([['a', 'b']]);
});

test('a read that fails leaves what was shown', async () => {
  const held: unknown[] = [];
  for (const answer of [
    async () => new Response('', { status: 500 }),
    async () => Response.json({}),
    async () => {
      throw new Error('offline');
    },
  ])
    await createAccessTokens((tokens) => held.push(tokens), answer)();

  expect(held).toEqual([]);
});

const now = Date.parse('2026-12-26T12:00:00Z');
for (const [expiresAt, expired, words] of [
  ['2027-01-02T12:00:00Z', false, 'expires in 7 days'],
  ['2026-12-29T09:00:00Z', false, 'expires in 3 days'],
  ['2026-12-27T13:00:00Z', false, 'expires in 2 days'],
  ['2026-12-27T12:00:00Z', false, 'expires within a day'],
  ['2026-12-26T13:00:00Z', false, 'expires within a day'],
  ['2026-12-26T11:00:00Z', false, 'has expired'],
  ['2026-12-25T11:00:00Z', true, 'has expired'],
] as const)
  test(`${expiresAt} reads "${words}"`, () => {
    expect(expiryWords({ expiresAt, expired }, now)).toBe(words);
  });
