import { describe, expect, test } from 'bun:test';
import { readDeploymentHistory, stateOf } from './deployment-history.js';

const target = {
  forge: 'github',
  fullName: 'example-org/shop-api',
  environment: 'production',
};

const answer =
  (body: unknown, status = 200) =>
  () =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

describe('readDeploymentHistory', () => {
  test('asks for one environment of one repository', async () => {
    const asked: string[] = [];
    const history = { environment: 'production', more: false, items: [] };
    const read = await readDeploymentHistory(target, (url) => {
      asked.push(url);
      return answer(history)();
    });
    expect(asked).toEqual([
      '/api/v1/environments/deployments?forge=github&fullName=example-org%2Fshop-api&environment=production',
    ]);
    expect(read).toEqual({ kind: 'ready', history });
  });

  test('says what the server said when the read is refused', async () => {
    const read = await readDeploymentHistory(
      target,
      answer({ error: 'Not on your board.' }, 404),
    );
    expect(read).toEqual({ kind: 'error', message: 'Not on your board.' });
  });

  test('keeps the status when the failure says nothing', async () => {
    const read = await readDeploymentHistory(target, () =>
      Promise.resolve(new Response('nope', { status: 500 })),
    );
    expect(read).toEqual({
      kind: 'error',
      message: 'The deployments could not be read (500).',
    });
  });

  test('turns a request that never arrived into an error', async () => {
    const read = await readDeploymentHistory(target, () =>
      Promise.reject(new Error('offline')),
    );
    expect(read).toEqual({ kind: 'error', message: 'offline' });
  });

  test('notices a session that ended', async () => {
    const read = await readDeploymentHistory(target, answer({}, 401));
    expect(read).toEqual({ kind: 'signed-out' });
  });
});

test('a succeeded deployment draws as deployed, the rest as they are', () => {
  expect(stateOf('success')).toBe('deployed');
  expect(stateOf('failed')).toBe('failed');
  expect(stateOf('approval')).toBe('approval');
});
