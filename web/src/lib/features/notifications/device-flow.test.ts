/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  type Choices,
  type Deps,
  loadChoices,
  saveChoices,
  sendTest,
  turnOff,
  turnOn,
} from './device-flow';

const CHOICES: Choices = {
  branchRed: true,
  branchGreen: false,
  reviewRequested: true,
  securityAlert: true,
  runHeld: true,
  scheduledRunFailed: true,
  runnerOffline: true,
  mirrorFailed: true,
  ownChangesRequested: true,
  ownChecksFailed: true,
  ownConflict: true,
  mentionedOrAssigned: true,
  deploymentFailed: true,
  actionsAllowanceLow: true,
  vulnerabilityReported: true,
  accessChanged: true,
  accessTokenExpiring: true,
  ownDequeued: true,
};
const SUB = {
  endpoint: 'https://push.example.test/abc',
  keys: { p256dh: 'p', auth: 'a' },
};

type Call = { method: string; path: string; body?: unknown };

// A device that records what it was asked, and answers from a table.
function device(
  over: Partial<Deps> = {},
  answers: Record<string, number> = {},
) {
  const calls: Call[] = [];
  const log: string[] = [];
  const deps: Deps = {
    permission: () => 'default',
    requestPermission: async () => {
      log.push('ask');
      return 'granted';
    },
    subscribe: async (key) => {
      log.push('subscribe:' + key);
      return SUB;
    },
    currentEndpoint: async () => SUB.endpoint,
    unsubscribe: async () => {
      log.push('unsubscribe');
    },
    request: async (method, path, body) => {
      calls.push({ method, path, body });
      const status = answers[method + ' ' + path] ?? 200;
      const json =
        path === '/api/v1/settings/notifications'
          ? { vapidPublicKey: 'KEY', events: CHOICES }
          : undefined;
      return { status, ok: status < 300, json };
    },
    ...over,
  };
  return { deps, calls, log };
}

describe('turnOn', () => {
  test('asks the browser first, then subscribes and saves the device', async () => {
    const { deps, calls, log } = device();
    const out = await turnOn(deps);
    expect(out).toEqual({
      kind: 'on',
      endpoint: SUB.endpoint,
      choices: CHOICES,
    });
    expect(log).toEqual(['ask', 'subscribe:KEY']);
    expect(calls.map((c) => c.method + ' ' + c.path)).toEqual([
      'GET /api/v1/settings/notifications',
      'PUT /api/v1/settings/notifications/subscription',
    ]);
    expect(calls[1]?.body).toEqual(SUB);
  });

  test('does not ask again when the browser already allowed it', async () => {
    const { deps, log } = device({ permission: () => 'granted' });
    await turnOn(deps);
    expect(log).not.toContain('ask');
  });

  test('a refusal is blocked and nothing is sent to the server', async () => {
    const { deps, calls } = device({ requestPermission: async () => 'denied' });
    expect(await turnOn(deps)).toEqual({ kind: 'blocked' });
    expect(calls).toEqual([]);
  });

  test('closing the question without answering stays off, quietly', async () => {
    const { deps, calls } = device({
      requestPermission: async () => 'default',
    });
    expect(await turnOn(deps)).toEqual({ kind: 'dismissed' });
    expect(calls).toEqual([]);
  });

  test('a server that does not save the device fails and drops the browser subscription', async () => {
    const { deps, log } = device(
      {},
      { 'PUT /api/v1/settings/notifications/subscription': 500 },
    );
    expect(await turnOn(deps)).toEqual({ kind: 'failed' });
    expect(log).toContain('unsubscribe');
  });

  test('a server that is full of devices says so and drops the browser subscription', async () => {
    const { deps, log } = device(
      {},
      { 'PUT /api/v1/settings/notifications/subscription': 409 },
    );
    expect(await turnOn(deps)).toEqual({ kind: 'full' });
    expect(log).toContain('unsubscribe');
  });

  test('a browser that cannot subscribe is reported apart from the server, with the error name', async () => {
    const { deps, calls } = device({
      subscribe: async () => {
        throw new DOMException('push service refused', 'AbortError');
      },
    });
    expect(await turnOn(deps)).toEqual({ kind: 'browser', name: 'AbortError' });
    expect(calls.map((c) => c.method)).toEqual(['GET']);
  });

  test('a subscribe failure that is not an Error still reports a name', async () => {
    const { deps } = device({
      subscribe: async () => {
        throw 'nope';
      },
    });
    expect(await turnOn(deps)).toEqual({ kind: 'browser', name: 'Error' });
  });

  test('a server that cannot be reached fails the same way', async () => {
    const { deps } = device({
      request: async () => {
        throw new Error('offline');
      },
    });
    expect(await turnOn(deps)).toEqual({ kind: 'failed' });
  });

  test('a signed-out session goes to sign-in', async () => {
    const { deps } = device({}, { 'GET /api/v1/settings/notifications': 401 });
    expect(await turnOn(deps)).toEqual({ kind: 'signin' });
  });
});

describe('turnOff', () => {
  test('forgets the device on the server, then in the browser', async () => {
    const { deps, calls, log } = device();
    expect(await turnOff(deps)).toBe('off');
    expect(calls).toEqual([
      {
        method: 'DELETE',
        path: '/api/v1/settings/notifications/subscription',
        body: { endpoint: SUB.endpoint },
      },
    ]);
    expect(log).toEqual(['unsubscribe']);
  });

  test('stays on when the server did not forget it', async () => {
    const { deps, log } = device(
      {},
      { 'DELETE /api/v1/settings/notifications/subscription': 500 },
    );
    expect(await turnOff(deps)).toBe('failed');
    expect(log).toEqual([]);
  });
});

describe('choices and the test notice', () => {
  test('loads the shared choices', async () => {
    const { deps } = device();
    expect(await loadChoices(deps)).toEqual({ kind: 'ok', choices: CHOICES });
  });

  test('a server without notifications says so', async () => {
    const { deps } = device({}, { 'GET /api/v1/settings/notifications': 503 });
    expect(await loadChoices(deps)).toEqual({ kind: 'unavailable' });
  });

  test('saves all the choices at once', async () => {
    const { deps, calls } = device();
    const next = { ...CHOICES, branchGreen: true };
    expect(await saveChoices(deps, next)).toBe('saved');
    expect(calls[0]).toEqual({
      method: 'PUT',
      path: '/api/v1/settings/notifications',
      body: next,
    });
  });

  test('a refused save is reported', async () => {
    const { deps } = device({}, { 'PUT /api/v1/settings/notifications': 500 });
    expect(await saveChoices(deps, CHOICES)).toBe('failed');
  });

  test('sends the test to this device only', async () => {
    const { deps, calls } = device();
    expect(await sendTest(deps)).toBe('sent');
    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/api/v1/settings/notifications/test',
      body: { endpoint: SUB.endpoint },
    });
  });

  test('a test that did not arrive is reported', async () => {
    const { deps } = device(
      {},
      { 'POST /api/v1/settings/notifications/test': 404 },
    );
    expect(await sendTest(deps)).toBe('failed');
  });
});
