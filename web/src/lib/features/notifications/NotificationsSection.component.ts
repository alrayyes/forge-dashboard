import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import './../../../../.storybook/app-styles.ts';
import { AXE_TAGS } from '../../dialogs/dialog-axe';
import type { Deps } from './device-flow';
import NotificationsSection from './NotificationsSection.svelte';

// The Settings card that turns on notices for this device (#8043). The browser
// and the server are played by Deps, so each state the mockup draws is shown.

const CHOICES = {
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

const root = document.createElement('div');
let shown: ReturnType<typeof mount> | undefined;

function deps(over: Partial<Deps> = {}, status: Record<string, number> = {}) {
  const requests: { method: string; path: string; body?: unknown }[] = [];
  const d: Deps = {
    permission: () => 'default',
    requestPermission: vi.fn(async () => 'granted' as const),
    subscribe: vi.fn(async () => SUB),
    currentEndpoint: async () => SUB.endpoint,
    unsubscribe: vi.fn(async () => {}),
    request: async (method, path, body) => {
      requests.push({ method, path, body });
      const code = status[method + ' ' + path] ?? 200;
      const json =
        path === '/api/v1/settings/notifications'
          ? { vapidPublicKey: 'KEY', events: CHOICES }
          : undefined;
      return { status: code, ok: code < 300, json };
    },
    ...over,
  };
  return { d, requests };
}

type Env = {
  ios?: boolean;
  installed?: boolean;
  supported?: boolean;
  subscribed?: boolean;
  agent?: string;
  touch?: boolean;
};

async function show(d: Deps, env: Env = {}) {
  // A device that is on was allowed, so the browser says granted.
  if (env.subscribed) d.permission = () => 'granted';
  document.body.appendChild(root);
  shown = mount(NotificationsSection, {
    target: root,
    props: {
      deps: d,
      env: {
        ios: false,
        installed: false,
        supported: true,
        subscribed: false,
        agent: 'Mozilla Chrome',
        touch: false,
        ...env,
      },
    },
  });
  flushSync();
  await settle();
}

const text = () => (root.textContent ?? '').replace(/\s+/g, ' ');
const settle = () =>
  vi.waitFor(() => expect(root.querySelector('[aria-busy="true"]')).toBeNull());
const master = () =>
  root.querySelector('button[role="switch"]') as HTMLButtonElement;
const named = (name: string) =>
  [...root.querySelectorAll('button')].find((b) =>
    b.textContent?.includes(name),
  ) as HTMLButtonElement;

async function clean() {
  const results = await axe.run(root, {
    runOnly: { type: 'tag', values: AXE_TAGS },
  });
  expect(results.violations).toEqual([]);
}

afterEach(async () => {
  if (shown) await unmount(shown);
  shown = undefined;
  root.remove();
  root.replaceChildren();
});

test('loads without asking the browser anything, and starts off', async () => {
  const { d, requests } = deps();
  await show(d);

  expect(d.requestPermission).not.toHaveBeenCalled();
  expect(d.subscribe).not.toHaveBeenCalled();
  expect(requests).toEqual([]);
  expect(master().getAttribute('aria-checked')).toBe('false');
  expect(text()).toContain(
    'your browser asks if the board may send notifications',
  );
  expect(text()).toContain('A main branch goes red');
  expect(text()).not.toContain('It’s green again');
  await clean();
});

test('pressing the switch asks, subscribes, saves and shows the choices', async () => {
  const { d, requests } = deps();
  await show(d);

  master().click();
  await vi.waitFor(() =>
    expect(master().getAttribute('aria-checked')).toBe('true'),
  );

  expect(d.requestPermission).toHaveBeenCalledOnce();
  expect(requests.map((r) => r.method + ' ' + r.path)).toContain(
    'PUT /api/v1/settings/notifications/subscription',
  );
  expect(text()).toContain('A new security alert opens');
  expect(text()).toContain('These choices count for every device you turn on.');
  await clean();
});

test('a refusal leaves the switch off and explains how to allow it again', async () => {
  const { d, requests } = deps({
    requestPermission: vi.fn(async () => 'denied' as const),
  });
  await show(d);

  master().click();
  await vi.waitFor(() =>
    expect(text()).toContain('Your browser is blocking notifications'),
  );

  expect(master().getAttribute('aria-checked')).toBe('false');
  expect(master().getAttribute('aria-disabled')).toBe('true');
  expect(root.querySelectorAll('ol li').length).toBeGreaterThan(1);
  expect(requests).toEqual([]);
  await clean();
});

test('a browser that blocked it before shows the steps at once', async () => {
  const { d } = deps({ permission: () => 'denied' });
  await show(d);

  expect(text()).toContain('It won’t ask again by itself');
  expect(master().getAttribute('aria-disabled')).toBe('true');
});

test('a browser without push says so and points to one that has it', async () => {
  const { d } = deps();
  await show(d, { supported: false });

  expect(text()).toContain('This browser can’t show notifications.');
  expect(text()).toContain('Chrome, Edge, Firefox or Safari');
  expect(master().getAttribute('aria-disabled')).toBe('true');
  await clean();
});

test('an iPhone outside the Home Screen is told to add the app first', async () => {
  const { d } = deps();
  await show(d, { ios: true, installed: false, supported: false });

  expect(text()).toContain('Put the board on your Home Screen first.');
  expect(text()).toContain('Add to Home Screen');
  expect(master().getAttribute('aria-disabled')).toBe('true');
  await clean();
});

test('a server that does not save the device keeps the switch off and says so', async () => {
  const { d } = deps(
    {},
    { 'PUT /api/v1/settings/notifications/subscription': 500 },
  );
  await show(d);

  master().click();
  await vi.waitFor(() =>
    expect(text()).toContain('Couldn’t turn notifications on.'),
  );

  expect(master().getAttribute('aria-checked')).toBe('false');
  expect(d.unsubscribe).toHaveBeenCalled();
  await clean();
});

test('a browser that cannot register the device says so, not that the server failed', async () => {
  const { d } = deps({
    subscribe: vi.fn(async () => {
      throw new DOMException('refused', 'NotAllowedError');
    }),
  });
  await show(d);

  master().click();
  await vi.waitFor(() =>
    expect(text()).toContain('Your browser couldn’t register this device'),
  );

  expect(text()).toContain('NotAllowedError');
  expect(text()).toContain('push service');
  expect(text()).toContain('Google Play Services');
  expect(text()).toContain('Firefox on Android');
  expect(text()).not.toContain('The server didn’t save this device');
  expect(master().getAttribute('aria-checked')).toBe('false');
  await clean();
});

test('the browser failure text fits a 390px phone without sideways scrolling', async () => {
  await page.viewport(390, 900);
  try {
    const { d } = deps({
      subscribe: vi.fn(async () => {
        throw new DOMException('refused', 'NotReadableError');
      }),
    });
    await show(d);

    master().click();
    await vi.waitFor(() => expect(text()).toContain('NotReadableError'));

    const card = root.querySelector('#notifications-card') as HTMLElement;
    expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
      document.documentElement.clientWidth,
    );
  } finally {
    await page.viewport(1920, 900);
  }
});

test('a server holding twenty devices tells you to turn one off first', async () => {
  const { d } = deps(
    {},
    { 'PUT /api/v1/settings/notifications/subscription': 409 },
  );
  await show(d);

  master().click();
  await vi.waitFor(() => expect(text()).toContain('Turn one off first'));

  expect(text()).not.toContain('Couldn’t turn notifications on.');
  expect(master().getAttribute('aria-checked')).toBe('false');
  expect(d.unsubscribe).toHaveBeenCalled();
  await clean();
});

test('a device that is on loads the shared choices and turning one off saves them all', async () => {
  const { d, requests } = deps();
  await show(d, { subscribed: true });
  await vi.waitFor(() => expect(text()).toContain('Tell me when'));

  const alert = named('A new security alert opens');
  expect(alert.getAttribute('aria-checked')).toBe('true');
  alert.click();
  await vi.waitFor(() =>
    expect(
      named('A new security alert opens').getAttribute('aria-checked'),
    ).toBe('false'),
  );

  const put = requests.find(
    (r) => r.method === 'PUT' && r.path === '/api/v1/settings/notifications',
  );
  expect(put?.body).toEqual({ ...CHOICES, securityAlert: false });
});

test('the newer switches show what is saved and turn off', async () => {
  const { d, requests } = deps();
  await show(d, { subscribed: true });
  await vi.waitFor(() => expect(text()).toContain('Tell me when'));

  for (const label of [
    'A self-hosted runner goes offline',
    'A push mirror starts failing',
    'Changes are requested on your pull request',
    'Checks fail on your pull request',
    'Your pull request gets a merge conflict',
    'Someone mentions or assigns you',
    'A deployment fails',
    'Included Actions use runs low',
    'A vulnerability is reported privately',
    'A deploy key or collaborator is added, or a repository goes public',
    'An organization’s access token is about to expire',
    'Your pull request drops out of the merge queue',
  ]) {
    expect(named(label).getAttribute('aria-checked')).toBe('true');
    named(label).click();
    await vi.waitFor(() =>
      expect(named(label).getAttribute('aria-checked')).toBe('false'),
    );
    await settle();
  }

  expect(requests.at(-1)?.body).toEqual({
    ...CHOICES,
    runnerOffline: false,
    mirrorFailed: false,
    ownChangesRequested: false,
    ownChecksFailed: false,
    ownConflict: false,
    mentionedOrAssigned: false,
    deploymentFailed: false,
    actionsAllowanceLow: false,
    vulnerabilityReported: false,
    accessChanged: false,
    accessTokenExpiring: false,
    ownDequeued: false,
  });
  await clean();
});

test('a choice that did not save goes back and says so', async () => {
  const { d } = deps({}, { 'PUT /api/v1/settings/notifications': 500 });
  await show(d, { subscribed: true });
  await vi.waitFor(() => expect(text()).toContain('Tell me when'));

  named('A main branch goes red').click();
  await vi.waitFor(() => expect(text()).toContain('Couldn’t save that choice'));

  expect(named('A main branch goes red').getAttribute('aria-checked')).toBe(
    'true',
  );
});

test('Send a test posts this device and reports it', async () => {
  const { d, requests } = deps();
  await show(d, { subscribed: true });
  await vi.waitFor(() => expect(text()).toContain('Send a test'));

  named('Send a test').click();
  await vi.waitFor(() => expect(text()).toContain('Test sent'));

  expect(requests.at(-1)).toEqual({
    method: 'POST',
    path: '/api/v1/settings/notifications/test',
    body: { endpoint: SUB.endpoint },
  });
});

test('turning it off forgets this device', async () => {
  const { d, requests } = deps();
  await show(d, { subscribed: true });

  master().click();
  await vi.waitFor(() =>
    expect(master().getAttribute('aria-checked')).toBe('false'),
  );

  expect(requests.some((r) => r.method === 'DELETE')).toBe(true);
  expect(d.unsubscribe).toHaveBeenCalled();
});

test('a device that is on holds a placeholder while its choices are read', async () => {
  const { d } = deps({ request: () => new Promise(() => {}) });
  document.body.appendChild(root);
  shown = mount(NotificationsSection, {
    target: root,
    props: {
      deps: { ...d, permission: () => 'granted' },
      env: { supported: true, subscribed: true },
    },
  });
  await vi.waitFor(() =>
    expect(
      root.querySelector('[aria-busy="true"] [data-testid="list-skeleton"]'),
    ).toBeTruthy(),
  );
  await vi.waitFor(() => expect(text()).toContain('Loading your choices…'));
  await clean();
});
