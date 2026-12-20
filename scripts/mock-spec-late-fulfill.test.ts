import { describe, expect, test } from 'bun:test';
import { finishTest, guardContext, startTest } from '../tests/mock-spec/guard';

type Handler = (route: unknown, request: unknown) => unknown;

// Registers a mock on a guarded context and returns what Playwright would call
// when the page asks for it.
function mocked(handler: Handler) {
  let routed: Handler = () => {};
  const context = {
    route: async (_url: unknown, inner: Handler) => {
      routed = inner;
    },
    unroute: async () => {},
    pages: () => [],
    on: () => {},
  };
  guardContext(context as never);
  void (context.route as (url: string, h: Handler) => unknown)(
    '**/api/**',
    handler,
  );
  return (route: unknown) => routed(route, {});
}

const route = () => ({
  request: () => ({
    method: () => 'GET',
    url: () => 'http://localhost/api/v1/issues/details?number=1',
  }),
  fulfill: async (_: unknown) => {},
});

const mismatch = { status: 200, contentType: 'application/json', body: '{}' };

type Fulfills = { fulfill(opts: unknown): Promise<void> };

describe('a mock fulfilled late', () => {
  test("is not the next test's problem", async () => {
    let answer = async () => {};
    const ask = mocked((r) => {
      answer = () => (r as Fulfills).fulfill(mismatch);
    });
    startTest();
    ask(route());
    startTest();
    await answer();
    expect(finishTest().problems).toEqual([]);
  });

  test('is still the problem of the test that asked', async () => {
    let answer = async () => {};
    const ask = mocked((r) => {
      answer = () => (r as Fulfills).fulfill(mismatch);
    });
    startTest();
    ask(route());
    await answer();
    expect(finishTest().problems.length).toBeGreaterThan(0);
  });
});
