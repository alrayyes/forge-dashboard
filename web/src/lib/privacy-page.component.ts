import axe from 'axe-core';
import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Privacy from '../routes/(app)/privacy/+page.svelte';

// The page describes what the code does. This renders it and checks the claims
// that were wrong before, its Help links and its accessibility (#8138).

test('says sign-in is a passkey or a forge account, with the extra cookie', async () => {
  const { container } = await render(Privacy);

  expect(container.textContent).toContain('GitHub or Forgejo account');
  expect(container.textContent).toContain('__Host-fd_login');
  expect(container.textContent).not.toContain('one session cookie');
});

test('names what is sealed, what is logged and what leaves the server', async () => {
  const { container } = await render(Privacy);
  const text = container.textContent ?? '';

  for (const word of [
    'ENCRYPTION_KEY',
    'Audit log',
    'SERVER_EVENTS_RETENTION',
    'FEDERATED_AVATARS',
    'OSV_ADVISORIES',
    'www.githubstatus.com',
  ])
    expect(text).toContain(word);
});

test('its Help links point at the guides about each claim', async () => {
  await render(Privacy);

  for (const [name, href] of [
    ['Sign in with a passkey', '/help/sign-in-with-a-passkey'],
    ['Use an API token', '/help/use-an-api-token'],
    ['Connect an AI client', '/help/connect-an-ai-client'],
    ['After a restart', '/help/after-a-restart'],
    ['Check advisories on Forgejo', '/help/check-advisories-on-forgejo'],
    ['Turn on notifications', '/help/turn-on-notifications'],
    [
      'How the dashboard looks after its webhooks',
      '/help/how-the-dashboard-looks-after-its-webhooks',
    ],
  ] as const)
    await expect
      .element(page.getByRole('link', { name }))
      .toHaveAttribute('href', href);
});

test.each([390, 768, 1280])('has no axe violations at %ipx', async (width) => {
  await page.viewport(width, 900);
  const { container } = await render(Privacy);

  const results = await axe.run(container);
  expect(results.violations).toEqual([]);
});
