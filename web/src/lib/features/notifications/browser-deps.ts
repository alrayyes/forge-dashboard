// The real browser and server behind the Notifications card (#8043). Only the
// card uses it, and only after a press: nothing here runs at load.

import { applicationServerKey, type Permission } from './card-state';
import type { Deps, Reply } from './device-flow';

const WORKER = '/sw.js';
// A worker that never activates would leave the switch busy for good.
const READY_MS = 10_000;

// `ready` against a clock, with the timer cleared once either one wins.
export async function whenReady<T>(
  ready: Promise<T>,
  ms: number = READY_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new DOMException('The service worker did not start.', 'TimeoutError'),
        ),
      ms,
    );
  });
  try {
    return await Promise.race([ready, late]);
  } finally {
    clearTimeout(timer);
  }
}

export function pushSupported(): boolean {
  return (
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

async function registration() {
  return navigator.serviceWorker.getRegistration('/');
}

export function browserDeps(): Deps {
  return {
    permission: () => Notification.permission as Permission,
    requestPermission: async () =>
      (await Notification.requestPermission()) as Permission,
    async subscribe(key) {
      await navigator.serviceWorker.register(WORKER, { scope: '/' });
      const reg = await whenReady(navigator.serviceWorker.ready);
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: applicationServerKey(key),
      });
      const json = sub.toJSON();
      return {
        endpoint: sub.endpoint,
        keys: {
          p256dh: json.keys?.p256dh ?? '',
          auth: json.keys?.auth ?? '',
        },
      };
    },
    async currentEndpoint() {
      const sub = await (await registration())?.pushManager.getSubscription();
      return sub?.endpoint ?? null;
    },
    async unsubscribe() {
      const sub = await (await registration())?.pushManager.getSubscription();
      await sub?.unsubscribe();
    },
    async request(method, path, body): Promise<Reply> {
      const res = await fetch(path, {
        method,
        headers: {
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = (res.headers.get('content-type') ?? '').includes('json')
        ? await res.json()
        : undefined;
      return { status: res.status, ok: res.ok, json };
    },
  };
}
