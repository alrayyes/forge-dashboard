/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readMilestones } from './milestones-read';

const reply = (status: number, body: unknown) => async () =>
  new Response(JSON.stringify(body), { status });

describe('readMilestones', () => {
  test('asks for every milestone with no state, so the page can filter without asking again', async () => {
    let asked = '';
    await readMilestones(async (url) => {
      asked = url;
      return new Response('{}', { status: 500 });
    });
    expect(asked).toBe('/api/v1/milestones');
  });

  test('hands back the list, the forges and whether it is still filling', async () => {
    const body = {
      milestones: [{ number: 1 }],
      forges: [{ forge: 'github', readable: true }],
      filling: true,
    };
    const read = await readMilestones(reply(200, body));
    expect(read as unknown).toEqual({ kind: 'ready', ...body });
  });

  test('a 401 is signed out', async () => {
    expect(await readMilestones(reply(401, {}))).toEqual({
      kind: 'signed-out',
    });
  });

  test("other failures carry the server's words, else the status", async () => {
    expect(await readMilestones(reply(500, { error: 'boom' }))).toEqual({
      kind: 'error',
      message: 'boom',
    });
    expect(
      await readMilestones(async () => new Response('x', { status: 502 })),
    ).toEqual({
      kind: 'error',
      message: 'The milestones could not be read (502).',
    });
  });

  test('a network failure is a result, not a throw', async () => {
    expect(
      await readMilestones(async () => {
        throw new Error('offline');
      }),
    ).toEqual({
      kind: 'error',
      message: 'The milestones could not be read. Check the connection.',
    });
  });
});
