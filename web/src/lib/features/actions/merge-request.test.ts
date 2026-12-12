import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import type { PullRequestItem } from '#lib/data/wire.js';
import { postMerge } from './merge-request.js';

const item = {
  forge: 'f',
  repo: 'o/n',
  number: 7,
  headSha: 'newer',
} as unknown as PullRequestItem;

afterEach(() => mock.restore());

function answer(response: Response) {
  return spyOn(globalThis, 'fetch').mockResolvedValue(response);
}

const sent = (fetched: ReturnType<typeof answer>) =>
  JSON.parse(String(fetched.mock.calls[0]?.[1]?.body));

test('the request carries the head the page showed', async () => {
  const fetched = answer(new Response(null, { status: 204 }));

  await postMerge(item, 'shown');

  expect(sent(fetched)).toEqual({
    forge: 'f',
    fullName: 'o/n',
    number: 7,
    expectedHeadSha: 'shown',
  });
});

test.each([undefined, ''])(
  'with no head (%p) the field is left out',
  async (head) => {
    const fetched = answer(new Response(null, { status: 204 }));

    await postMerge(item, head);

    expect(sent(fetched)).toEqual({ forge: 'f', fullName: 'o/n', number: 7 });
  },
);

test('a refusal rejects with the server code', async () => {
  answer(
    Response.json(
      { code: 'head_moved', message: 'The branch changed.' },
      { status: 409 },
    ),
  );

  expect(postMerge(item, 'shown')).rejects.toMatchObject({
    code: 'head_moved',
    status: 409,
  });
});
