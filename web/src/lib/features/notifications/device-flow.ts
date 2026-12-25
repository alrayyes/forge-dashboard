// What pressing each control on the Notifications card does, against the
// browser and the server, both passed in so a test can play either (#8043).
// The browser must be asked before anything is awaited that is not the
// person's own tap: iOS drops a permission question raised later.
import type { Schema } from '../../data/api.js';
import type { Permission } from './card-state';

const BASE = '/api/v1/settings/notifications';

export type Choices = Schema<'NotificationEvents'>;

export interface Reply {
  status: number;
  ok: boolean;
  json?: unknown;
}

export interface Deps {
  permission(): Permission;
  requestPermission(): Promise<Permission>;
  /** Registers the service worker and makes the push subscription. */
  subscribe(applicationServerKey: string): Promise<Schema<'PushSubscription'>>;
  currentEndpoint(): Promise<string | null>;
  unsubscribe(): Promise<void>;
  /** Rejects when the server cannot be reached. */
  request(method: string, path: string, body?: unknown): Promise<Reply>;
}

export type TurnOnOutcome =
  | { kind: 'on'; endpoint: string; choices: Choices }
  | { kind: 'blocked' }
  | { kind: 'dismissed' }
  | { kind: 'signin' }
  | { kind: 'full' }
  /** The browser could not register this device (service worker or push). */
  | { kind: 'browser'; name: string }
  | { kind: 'failed' };

export async function turnOn(d: Deps): Promise<TurnOnOutcome> {
  let permission = d.permission();
  if (permission === 'default') permission = await d.requestPermission();
  if (permission === 'denied') return { kind: 'blocked' };
  if (permission !== 'granted') return { kind: 'dismissed' };
  let subscribed = false;
  try {
    const config = await d.request('GET', BASE);
    if (config.status === 401) return { kind: 'signin' };
    const body = config.json as Schema<'NotificationsResponse'> | undefined;
    if (!config.ok || !body) return { kind: 'failed' };
    let sub: Awaited<ReturnType<Deps['subscribe']>>;
    try {
      sub = await d.subscribe(body.vapidPublicKey);
    } catch (err) {
      // The server did nothing wrong: say the phone's browser refused.
      return { kind: 'browser', name: errorName(err) };
    }
    subscribed = true;
    const saved = await d.request('PUT', BASE + '/subscription', sub);
    if (saved.status === 401) return { kind: 'signin' };
    if (saved.status === 409) {
      // The server holds its limit of devices. Say so, rather than "failed".
      await d.unsubscribe().catch(() => {});
      return { kind: 'full' };
    }
    if (!saved.ok) throw new Error('not saved');
    return { kind: 'on', endpoint: sub.endpoint, choices: body.events };
  } catch {
    // The server never kept it, so the browser must not hold a stray one.
    if (subscribed) await d.unsubscribe().catch(() => {});
    return { kind: 'failed' };
  }
}

function errorName(err: unknown): string {
  return err instanceof Error && err.name ? err.name : 'Error';
}

export async function turnOff(d: Deps): Promise<'off' | 'failed'> {
  try {
    const endpoint = await d.currentEndpoint();
    if (endpoint) {
      const gone = await d.request('DELETE', BASE + '/subscription', {
        endpoint,
      } satisfies Schema<'PushDevice'>);
      if (!gone.ok) return 'failed';
    }
    await d.unsubscribe();
    return 'off';
  } catch {
    return 'failed';
  }
}

export type LoadOutcome =
  | { kind: 'ok'; choices: Choices }
  | { kind: 'unavailable' }
  | { kind: 'signin' }
  | { kind: 'failed' };

export async function loadChoices(d: Deps): Promise<LoadOutcome> {
  try {
    const got = await d.request('GET', BASE);
    if (got.status === 401) return { kind: 'signin' };
    if (got.status === 503) return { kind: 'unavailable' };
    const body = got.json as Schema<'NotificationsResponse'> | undefined;
    return got.ok && body
      ? { kind: 'ok', choices: body.events }
      : { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}

export async function saveChoices(
  d: Deps,
  choices: Choices,
): Promise<'saved' | 'failed'> {
  try {
    return (await d.request('PUT', BASE, choices)).ok ? 'saved' : 'failed';
  } catch {
    return 'failed';
  }
}

export async function sendTest(d: Deps): Promise<'sent' | 'failed'> {
  try {
    const endpoint = await d.currentEndpoint();
    if (!endpoint) return 'failed';
    const sent = await d.request('POST', BASE + '/test', {
      endpoint,
    } satisfies Schema<'PushDevice'>);
    return sent.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}
