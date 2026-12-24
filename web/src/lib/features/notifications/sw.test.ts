/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

// The service worker is a hand-written static file the Go server ships, so the
// test loads that file and plays the browser's side of it (#8043).
const SOURCE = readFileSync(
  new URL('../../../../../internal/api/static/sw.js', import.meta.url),
  'utf8',
);

type Listener = (event: unknown) => void;

function boot(
  open: {
    url: string;
    focus(): Promise<unknown>;
    navigate(u: string): Promise<unknown>;
  }[] = [],
) {
  const listeners: Record<string, Listener> = {};
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const scope = {
    addEventListener: (type: string, fn: Listener) => {
      listeners[type] = fn;
    },
    registration: {
      showNotification: async (
        title: string,
        options: Record<string, unknown>,
      ) => {
        shown.push({ title, options });
      },
    },
    clients: {
      matchAll: async () => open,
      openWindow: async (url: string) => {
        opened.push(url);
      },
    },
    location: { origin: 'https://board.example.test' },
  };
  new Function('self', SOURCE)(scope);
  return { listeners, shown, opened };
}

// Runs a handler and waits for the promise it handed to waitUntil.
async function fire(fn: Listener | undefined, event: Record<string, unknown>) {
  let pending: Promise<unknown> = Promise.resolve();
  fn?.({ ...event, waitUntil: (p: Promise<unknown>) => (pending = p) });
  await pending;
}

const payload = (data: unknown) => ({ data: { json: () => data } });

describe('push', () => {
  test('shows the title and body it was sent, tagged so green replaces red', async () => {
    const { listeners, shown } = boot();
    await fire(
      listeners.push,
      payload({
        title: 'forge: main is red',
        body: 'Open Forge Board to see what failed',
        tag: 'main-red:forge',
        url: '/?repo=forge',
      }),
    );
    expect(shown).toHaveLength(1);
    expect(shown[0]?.title).toBe('forge: main is red');
    expect(shown[0]?.options).toMatchObject({
      body: 'Open Forge Board to see what failed',
      tag: 'main-red:forge',
      data: { url: '/?repo=forge' },
    });
  });

  test('a push with no usable payload still shows something, so the browser stays satisfied', async () => {
    const { listeners, shown } = boot();
    await fire(listeners.push, { data: null });
    expect(shown[0]?.title).toBe('Forge Board');
  });

  test('a payload that is not JSON is treated as no payload', async () => {
    const { listeners, shown } = boot();
    await fire(listeners.push, {
      data: {
        json: () => {
          throw new Error('bad');
        },
      },
    });
    expect(shown[0]?.title).toBe('Forge Board');
  });
});

describe('notificationclick', () => {
  const click = (url?: string) => ({
    notification: { data: url === undefined ? {} : { url }, close: () => {} },
  });

  test('opens the page the notice names when no window is open', async () => {
    const { listeners, opened } = boot();
    await fire(listeners.notificationclick, click('/?repo=forge'));
    expect(opened).toEqual(['/?repo=forge']);
  });

  test('uses a window that is already open instead of a second one', async () => {
    const navigated: string[] = [];
    let focused = 0;
    const { listeners, opened } = boot([
      {
        url: 'https://board.example.test/settings',
        focus: async () => {
          focused++;
        },
        navigate: async (u) => {
          navigated.push(u);
        },
      },
    ]);
    await fire(listeners.notificationclick, click('/?repo=forge'));
    expect(focused).toBe(1);
    expect(navigated).toEqual(['/?repo=forge']);
    expect(opened).toEqual([]);
  });

  // A page loaded before the worker took over can be focused but not
  // navigated: the browser refuses.
  test('opens a new window when the open one cannot be navigated', async () => {
    const { listeners, opened } = boot([
      {
        url: 'https://board.example.test/settings',
        focus: async () => {},
        navigate: async () => {
          throw new TypeError('not controlled');
        },
      },
    ]);
    await fire(listeners.notificationclick, click('/?repo=forge'));
    expect(opened).toEqual(['/?repo=forge']);
  });

  test('falls back to the board when the notice names no page', async () => {
    const { listeners, opened } = boot();
    await fire(listeners.notificationclick, click());
    expect(opened).toEqual(['/']);
  });

  // new URL() keeps the empty segment, so a path of //host/x would be read
  // by openWindow as a link to another site.
  test.each([
    '/.//evil.example.test/x',
    '/a/../..//evil.example.test',
    '//evil.example.test/x',
  ])('never hands over a protocol-relative path: %s', async (url) => {
    const { listeners, opened } = boot();
    await fire(listeners.notificationclick, click(url));
    expect(opened).toEqual(['/']);
  });

  test('refuses to open a page on another site', async () => {
    const { listeners, opened } = boot();
    await fire(
      listeners.notificationclick,
      click('https://evil.example.test/x'),
    );
    expect(opened).toEqual(['/']);
  });
});
