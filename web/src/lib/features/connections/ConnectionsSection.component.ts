import { expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { Schema } from '../../data/api.js';
import ConnectionsSection from './ConnectionsSection.svelte';

// The two Connections cards as the Settings page draws them: the token and
// username fields, their badges, hints and refusals. The sign-in area inside
// each card is connections.component.ts; here it is only that it is mounted.

const settings = {
  githubOAuthConfigured: false,
  githubOAuthConnected: false,
  githubLogin: '',
  githubTokenSet: false,
  githubAppInstallationId: 0,
  githubUsername: '',
  forgejoOAuthConfigured: false,
  forgejoOAuthConnected: false,
  forgejoUsername: '',
  forgejoUrl: '',
  forgejoTokenSet: false,
} as unknown as Schema<'SettingsResponse'>;

const base = {
  githubToken: '',
  githubTokenShown: false,
  githubUsername: '',
  githubAppInstallationId: '',
  forgejoUrl: '',
  forgejoToken: '',
  forgejoTokenShown: false,
  forgejoUsername: '',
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
  githubTokenSet: false,
  githubAppConfigured: false,
  forgejoTokenSet: false,
  skippedAvatarHostList: [] as string[],
  fieldErrors: {} as Record<string, string>,
  saving: false,
  disconnecting: null,
  revokeFoundLater: false,
  unsavedGroups: [] as string[],
  typedForgejo: false,
  onretry: () => {},
  onpending: () => {},
  ondisconnecting: () => {},
  ondisconnected: () => {},
};

test('shows a card for each forge with its token and username fields', async () => {
  await render(ConnectionsSection, base);
  await expect
    .element(page.getByRole('heading', { name: 'GitHub', level: 2 }))
    .toBeVisible();
  await expect
    .element(page.getByRole('heading', { name: 'Forgejo', level: 2 }))
    .toBeVisible();
  await expect.element(page.getByLabelText('Instance URL')).toBeVisible();
  await expect
    .element(page.getByLabelText(/^Personal access token/))
    .toBeVisible();
  await expect.element(page.getByLabelText(/^API token/)).toBeVisible();
});

test('keeps a token masked until the person asks to see it', async () => {
  await render(ConnectionsSection, base);
  const token = page.getByLabelText(/^Personal access token/);
  await expect.element(token).toHaveAttribute('type', 'password');
  await userEvent.click(
    page.getByRole('button', { name: 'Show personal access token' }),
  );
  await expect.element(token).toHaveAttribute('type', 'text');
  await expect
    .element(page.getByRole('button', { name: 'Hide personal access token' }))
    .toBeVisible();
});

test('says a saved token is kept, and offers to leave the field blank', async () => {
  await render(ConnectionsSection, {
    ...base,
    githubTokenSet: true,
    forgejoTokenSet: true,
  });
  await expect
    .element(page.getByText('Token saved. Leave blank to keep it.').first())
    .toBeVisible();
  await expect
    .element(page.getByLabelText(/^Personal access token/))
    .toHaveAttribute('placeholder', 'Unchanged');
});

test('flags a field the server refused and shows the refusal', async () => {
  await render(ConnectionsSection, {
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

test('shows the App installation field only when the App is configured', async () => {
  const { rerender } = await render(ConnectionsSection, base);
  await expect
    .element(page.getByLabelText(/GitHub App installation ID/))
    .not.toBeVisible();
  await rerender({ ...base, githubAppConfigured: true });
  await expect
    .element(page.getByLabelText(/GitHub App installation ID/))
    .toBeVisible();
});

test('points the token help at the typed instance, and waits until there is one', async () => {
  const { rerender } = await render(ConnectionsSection, base);
  await page.getByText('What does this token need?').nth(1).click();
  await expect
    .element(page.getByText('(fill in the instance URL above first)'))
    .toBeVisible();
  await rerender({ ...base, forgejoUrl: 'git.example.com/' });
  await expect
    .element(page.getByRole('link', { name: /token settings/ }))
    .toHaveAttribute(
      'href',
      'https://git.example.com/user/settings/applications',
    );
});

test('locks the instance URL while Forgejo sign-in is connected', async () => {
  await render(ConnectionsSection, {
    ...base,
    savedSettings: { ...settings, forgejoOAuthConnected: true },
  });
  await expect
    .element(page.getByLabelText('Instance URL'))
    .toHaveAttribute('readonly');
  await expect
    .element(page.getByText('Disconnect to use a different instance.'))
    .toBeVisible();
});

test('names the hosts whose avatars are skipped', async () => {
  await render(ConnectionsSection, {
    ...base,
    skippedAvatarHostList: ['avatars.example.com'],
  });
  await expect.element(page.getByText('avatars.example.com')).toBeVisible();
  await expect
    .element(page.getByText(/Initials are shown instead/))
    .toBeVisible();
});

test('lets the person type into a field', async () => {
  await render(ConnectionsSection, base);
  await userEvent.fill(page.getByLabelText('Instance URL'), 'git.example.com');
  await expect
    .element(page.getByLabelText('Instance URL'))
    .toHaveValue('git.example.com');
});
