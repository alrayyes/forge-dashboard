import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { AXE_TAGS } from '#lib/dialogs/dialog-axe.js';
import { mockFetch } from '../../../../.storybook/mock-fetch.js';
import type { Schema } from '../../data/api.js';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '../../data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '../../data/forges.js';
import { teachShippedForges } from '../../data/forges-fixture.js';
import ConnectionsCards from './ConnectionsCards.svelte';

// The two Connections cards as the Settings page draws them: the token and
// address fields, their badges, hints and refusals. The sign-in area inside
// each card is connections.component.ts; here it is only that it is mounted.

const settings = {
  githubOAuthConfigured: false,
  githubOAuthConnected: false,
  githubLogin: '',
  githubAppInstalled: false,
  forgejoOAuthConnected: false,
  forgejoUrl: '',
} as unknown as Schema<'SettingsResponse'>;

let restore = () => {};
afterEach(() => {
  restore();
  vi.useRealTimers();
});

const base = {
  forgejoUrl: '',
  savedSettings: null,
  setupFacts: null,
  setupFactsFailed: false,
  signInReturn: {
    forge: 'github' as const,
    message: '',
    installRequested: false,
    installationsUnreadable: false,
  },
  listedBefore: null,
  skippedAvatarHostList: [] as string[],
  fieldErrors: {} as Record<string, string>,
  saving: false,
  appBusy: false,
  unsavedGroups: [] as string[],
  typedForgejo: false,
  onretry: () => {},
  onpending: () => {},
  onappbusy: () => {},
};

test('flags a field the server refused and shows the refusal', async () => {
  await render(ConnectionsCards, {
    ...base,
    fieldErrors: { forgejoUrl: 'Not a URL' },
  });
  const url = page.getByLabelText('Instance URL');
  await expect.element(url).toHaveAttribute('aria-invalid', 'true');
  await expect
    .element(url)
    .toHaveAttribute('aria-describedby', 'forgejo-url-hint forgejo-url-error');
  await expect.element(page.getByText('Not a URL')).toBeVisible();
});

async function expectNoAxeViolations(node: Element) {
  const result = await axe.run(node, {
    runOnly: { type: 'tag', values: AXE_TAGS },
  });
  expect(result.violations).toEqual([]);
}

test('hides the instance URL once Forgejo is connected', async () => {
  const { container } = await render(ConnectionsCards, {
    ...base,
    savedSettings: { ...settings, forgejoOAuthConnected: true },
    forgejoUrl: 'https://git.example.com',
  });
  await expect
    .element(page.getByLabelText('Instance URL'))
    .not.toBeInTheDocument();
  await expect
    .element(page.getByText('Disconnect to use a different instance.'))
    .not.toBeInTheDocument();
  await expectNoAxeViolations(container);
});

test('keeps the instance URL editable while Forgejo is not connected', async () => {
  const { container } = await render(ConnectionsCards, {
    ...base,
    savedSettings: settings,
  });
  const url = page.getByLabelText('Instance URL');
  await expect.element(url).toBeVisible();
  await expect.element(url).not.toHaveAttribute('readonly');
  await expect
    .element(page.getByText('The address of your Forgejo instance.'))
    .toBeVisible();
  await expectNoAxeViolations(container);
});

test('brings the instance URL back, filled in, after a disconnect', async () => {
  const { props, values } = bound({ forgejoUrl: 'https://git.example.com' });
  props.savedSettings = { ...settings, forgejoOAuthConnected: true };
  const screen = await render(ConnectionsCards, props);
  await expect
    .element(page.getByLabelText('Instance URL'))
    .not.toBeInTheDocument();
  await screen.rerender({ savedSettings: settings });
  await expect
    .element(page.getByLabelText('Instance URL'))
    .toHaveValue('https://git.example.com');
  expect(values.forgejoUrl).toBe('https://git.example.com');
});

test('names the hosts whose avatars are skipped', async () => {
  await render(ConnectionsCards, {
    ...base,
    skippedAvatarHostList: ['avatars.example.com'],
  });
  await expect.element(page.getByText('avatars.example.com')).toBeVisible();
  await expect
    .element(page.getByText(/Initials are shown instead/))
    .toBeVisible();
});

test('lets the person type into a field', async () => {
  await render(ConnectionsCards, base);
  await userEvent.fill(page.getByLabelText('Instance URL'), 'git.example.com');
  await expect
    .element(page.getByLabelText('Instance URL'))
    .toHaveValue('git.example.com');
});

// Props the way `bind:` hands them over: a getter and a setter per field, so
// what the section writes comes back to the test.
function bound(initial: Record<string, string | boolean> = {}) {
  const values: Record<string, string | boolean> = {
    forgejoUrl: '',
    ...initial,
  };
  const props: Record<string, unknown> = { ...base };
  for (const key of Object.keys(values)) {
    Object.defineProperty(props, key, {
      enumerable: true,
      get: () => values[key],
      set: (v) => {
        values[key] = v;
      },
    });
  }
  return { props, values };
}

test('writes what is typed back to the page, field by field', async () => {
  const { props, values } = bound();
  await render(ConnectionsCards, props);
  await userEvent.fill(page.getByLabelText('Instance URL'), 'git.example.com');
  expect(values).toMatchObject({
    forgejoUrl: 'git.example.com',
  });
});

test('shows what the page already holds in the fields', async () => {
  const { props } = bound({
    forgejoUrl: 'git.held.example',
  });
  await render(ConnectionsCards, props);
  await expect
    .element(page.getByLabelText('Instance URL'))
    .toHaveValue('git.held.example');
});

test('ties each field to its hint, the refusal when there is one, and the avatar note', async () => {
  await render(ConnectionsCards, {
    ...base,
    fieldErrors: { forgejoUrl: 'Not a URL' },
    skippedAvatarHostList: ['avatars.example.com'],
  });
  await expect
    .element(page.getByLabelText('Instance URL'))
    .toHaveAttribute(
      'aria-describedby',
      'forgejo-url-hint forgejo-url-error forgejo-avatar-skipped',
    );
});

// The sign-in cards report to the page through the section.
const connected = {
  ...settings,
  githubOAuthConnected: true,
  githubLogin: 'octo-demo',
  forgejoOAuthConnected: true,
  forgejoLogin: 'octo-demo',
  forgejoUrl: 'https://git.example.com',
} as unknown as Schema<'SettingsResponse'>;

const setupFacts = {
  refreshed: true,
  github: {
    configured: true,
    installUrl: 'https://github.com/apps/demo/installations/new',
    authorized: true,
    account: 'octo-demo',
    installations: [],
    installationsUnavailable: false,
    repositoryCount: 0,
  },
  forgejo: {
    redirectUri:
      'https://board.example.com/api/v1/connections/forgejo/callback',
    scopes: ['read:user'],
    instanceUrl: '',
    clientId: '',
    linked: true,
    account: 'octo-demo',
    repositoryCount: 0,
    reachable: true,
    choices: null,
  },
} as unknown as Schema<'SetupResponse'>;

test('neither card signs in or out, nor speaks of Dependabot, once connected', async () => {
  answer();
  const screen = await render(ConnectionsCards, {
    ...base,
    savedSettings: { ...connected, githubOAuthConfigured: true },
    setupFacts,
  });
  await expect
    .element(screen.getByText('Connected to git.example.com'))
    .toBeVisible();
  await expect.element(screen.getByRole('checkbox')).not.toBeInTheDocument();
  await expect
    .element(
      screen.getByRole('button', { name: /Sign in|Connect GitHub|Disconnect/ }),
    )
    .not.toBeInTheDocument();
  await expect.element(screen.getByText(/Dependabot/)).not.toBeInTheDocument();
});

function answer() {
  restore = mockFetch([
    { match: /\/api\/v1\/connections\/github\/app$/, hang: true },
  ]);
}

for (const forge of ['GitHub', 'Forgejo'] as const) {
  const key = forge.toLowerCase();

  test(`${forge}: Try again reaches the page's retry`, async () => {
    const onretry = vi.fn();
    await render(ConnectionsCards, {
      ...base,
      savedSettings: settings,
      setupFactsFailed: true,
      onretry,
    });
    await page
      .getByRole('button', { name: `Try again: ${forge} setup details` })
      .click();
    expect(onretry).toHaveBeenCalledTimes(1);
  });
}

test('Forgejo: tells the page when a sign-in form holds something typed', async () => {
  const onpending = vi.fn();
  await render(ConnectionsCards, {
    ...base,
    savedSettings: settings,
    setupFacts,
    onpending,
  });
  await expect.poll(() => onpending.mock.lastCall?.[0]).toBe(false);
  await page.getByLabelText(/^Client ID/).fill('demo-client');
  await expect.poll(() => onpending.mock.lastCall?.[0]).toBe(true);
});

test("each card heading leads with its forge's mark, also when the read lands late (#8510)", async () => {
  await render(ConnectionsCards, base);
  teachShippedForges();
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
  } as never);

  for (const name of ['GitHub', 'Forgejo']) {
    const heading = page.getByRole('heading', { name, exact: true, level: 2 });
    await expect
      .poll(() => heading.element().querySelector('svg.forge-mark'))
      .not.toBeNull();
  }
  resetDashboardRead();
  resetForgeCapabilities();
});

test('both cards hold a placeholder while the settings are read', async () => {
  const { container } = await render(ConnectionsCards, base);
  const busy = container.querySelectorAll('.card[aria-busy="true"]');
  expect(busy).toHaveLength(2);
  for (const card of busy)
    expect(card.querySelector('[data-testid="list-skeleton"]')).toBeTruthy();
  for (const forge of ['GitHub', 'Forgejo'])
    await expect
      .element(page.getByText(`Loading the ${forge} connection…`))
      .toBeInTheDocument();
});

test('settings that could not be read leave no placeholder', async () => {
  const { container } = await render(ConnectionsCards, {
    ...base,
    readFailed: true,
  });
  expect(container.querySelector('[aria-busy="true"]')).toBeNull();
  expect(container.querySelector('[data-testid="list-skeleton"]')).toBeNull();
});
