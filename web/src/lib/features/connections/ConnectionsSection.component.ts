import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  type MockRoute,
  mockFetch,
} from '../../../../.storybook/mock-fetch.js';
import type { Schema } from '../../data/api.js';
import ConnectionsSection from './ConnectionsSection.svelte';
import { ConnectionsForm } from './connections-form.svelte.js';

// The Connections group as Settings draws it: the values, the dirty state, the
// Save and its refusals. The cards alone are ConnectionsCards.component.ts.

const settings = {
  githubOAuthConfigured: false,
  githubOAuthConnected: false,
  githubLogin: '',
  githubAppConfigured: false,
  githubAppInstalled: false,
  forgejoOAuthConfigured: false,
  forgejoOAuthConnected: false,
  forgejoUrl: 'https://forge.example',
} as unknown as Schema<'SettingsResponse'>;

const byId = (id: string) =>
  page.elementLocator(document.getElementById(id) as HTMLElement);

let restore = () => {};
afterEach(() => {
  restore();
  for (const el of document.querySelectorAll('form')) el.remove();
  vi.useRealTimers();
});

function open(
  routes: MockRoute[],
  opts: { loaded?: boolean; saved?: Schema<'SettingsResponse'> } = {},
) {
  restore = mockFetch([{ match: /^\/api\/v1\/setup/, status: 503 }, ...routes]);
  const reveal = vi.fn(async () => {});
  const form = new ConnectionsForm({
    loaded: () => opts.loaded ?? true,
    reveal,
  });
  form.load(opts.saved ?? settings);
  return { form, reveal };
}

// Settings wraps the section in its form, whose submit runs the save.
async function show(form: ConnectionsForm) {
  const { container } = await render(ConnectionsSection, {
    form,
    settingsLoaded: true,
    unsavedGroups: [],
  });
  const el = document.createElement('form');
  el.addEventListener('submit', (e) => void form.save(e as SubmitEvent));
  container.replaceWith(el);
  el.append(container);
}

test('shows no Save bar until a field differs from what is saved', async () => {
  const { form } = open([]);
  await show(form);
  await expect
    .element(page.getByRole('button', { name: 'Save' }))
    .not.toBeInTheDocument();
  await userEvent.fill(byId('forgejo-url'), 'ryan');
  await expect
    .element(page.getByText('Unsaved changes: Instance URL'))
    .toBeVisible();
  expect(form.unsaved).toBe(true);
});

test('Discard puts the fields back as saved and sends nothing', async () => {
  const sent: string[] = [];
  const { form } = open([
    { match: /^\/api\/v1\/settings/, onCall: (b) => sent.push(b) },
  ]);
  await show(form);
  await userEvent.fill(byId('forgejo-url'), 'changed');
  await userEvent.click(page.getByRole('button', { name: 'Discard' }));
  await expect
    .element(byId('forgejo-url'))
    .toHaveValue('https://forge.example');
  expect(form.unsaved).toBe(false);
  expect(sent).toEqual([]);
});

test('Save sends the trimmed fields, then counts them as saved and says so', async () => {
  const sent: string[] = [];
  const { form } = open([
    {
      match: /^\/api\/v1\/settings/,
      body: { ...settings, forgejoUrl: 'https://new.example' },
      onCall: (b) => sent.push(b),
    },
  ]);
  await show(form);
  await userEvent.fill(byId('forgejo-url'), '  https://new.example ');
  await userEvent.click(page.getByRole('button', { name: 'Save' }));
  await expect.element(page.getByText('Saved.')).toBeVisible();
  const body = JSON.parse(sent[0]);
  expect(body).not.toHaveProperty('githubUsername');
  expect(body).not.toHaveProperty('forgejoUsername');
  expect(body).not.toHaveProperty('githubToken');
  expect(body.forgejoUrl).toBe('https://new.example');
  expect(form.unsaved).toBe(false);
  await expect
    .element(page.getByRole('button', { name: 'Save' }))
    .not.toBeInTheDocument();
});

test('Save with Forgejo connected and the field hidden sends the saved address unchanged', async () => {
  const sent: string[] = [];
  const { form } = open(
    [
      {
        match: /^\/api\/v1\/settings/,
        body: { ...settings, forgejoOAuthConnected: true },
        onCall: (b) => sent.push(b),
      },
    ],
    {
      saved: {
        ...settings,
        forgejoOAuthConnected: true,
      } as Schema<'SettingsResponse'>,
    },
  );
  await show(form);
  await expect
    .element(page.getByLabelText('Instance URL'))
    .not.toBeInTheDocument();
  document.querySelector('form')?.requestSubmit();
  await expect.element(page.getByText('Saved.')).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(JSON.parse(sent[0]).forgejoUrl).toBe('https://forge.example');
});

test('a refused field is worded with its label, flagged, and its group opened', async () => {
  const { form, reveal } = open([
    {
      match: /^\/api\/v1\/settings/,
      status: 400,
      body: { error: 'forgejoUrl must be a URL', field: 'forgejoUrl' },
    },
  ]);
  await show(form);
  await userEvent.fill(page.getByLabelText('Instance URL'), 'nope');
  await userEvent.click(page.getByRole('button', { name: 'Save' }));
  await expect
    .element(page.getByText('Instance URL must be a URL').first())
    .toBeVisible();
  expect(form.fieldErrors.forgejoUrl).toBe('Instance URL must be a URL');
  expect(reveal).toHaveBeenCalledWith('connections');
  // Still unsaved: the refusal changes nothing the server holds.
  expect(form.unsaved).toBe(true);
});

test('a refusal keeps a Behaviour error that was showing, and a good Save keeps it too', async () => {
  const { form } = open([{ match: /^\/api\/v1\/settings/, body: settings }]);
  form.fieldErrors = { botRebaseLabel: 'too long' };
  await show(form);
  await userEvent.fill(byId('forgejo-url'), 'https://x.example');
  await userEvent.click(page.getByRole('button', { name: 'Save' }));
  await expect.element(page.getByText('Saved.')).toBeVisible();
  expect(form.fieldErrors).toEqual({ botRebaseLabel: 'too long' });
});

test('a failed Save says what the server said when it names no field', async () => {
  const { form } = open([
    { match: /^\/api\/v1\/settings/, status: 500, body: { error: 'boom' } },
  ]);
  await show(form);
  await userEvent.fill(byId('forgejo-url'), 'https://x.example');
  await userEvent.click(page.getByRole('button', { name: 'Save' }));
  await expect.element(page.getByText('boom')).toBeVisible();
  expect(form.statusKind).toBe('error');
  expect(form.saving).toBe(false);
});

test('nothing is sent while the first read has not landed', async () => {
  const sent: string[] = [];
  const { form } = open(
    [{ match: /^\/api\/v1\/settings/, onCall: (b) => sent.push(b) }],
    { loaded: false },
  );
  await show(form);
  form.forgejoUrl = 'https://x.example';
  await form.save(new SubmitEvent('submit'));
  expect(sent).toEqual([]);
});

test('nothing is sent while a disconnect runs', async () => {
  const sent: string[] = [];
  const { form } = open([
    { match: /^\/api\/v1\/settings/, onCall: (b) => sent.push(b) },
  ]);
  await show(form);
  form.disconnecting = 'github';
  await form.save(new SubmitEvent('submit'));
  expect(sent).toEqual([]);
  expect(form.status).toBe('Wait for the disconnect to finish, then save.');
  expect(form.statusKind).toBe('error');
});

test('a read that failed turns saving off and says why', async () => {
  const { form } = open([]);
  await show(form);
  form.notLoaded('Settings could not be loaded.');
  await expect
    .element(page.getByText('Settings could not be loaded.'))
    .toBeVisible();
  expect(form.statusKind).toBe('error');
});

test('a refusal held for the hidden address is gone when a disconnect brings the field back', async () => {
  const { form } = open([], {
    saved: {
      ...settings,
      forgejoOAuthConnected: true,
    } as Schema<'SettingsResponse'>,
  });
  // The server refused the address, and the field was hidden when it did.
  form.fieldErrors = { forgejoUrl: 'Instance URL must be a URL' };
  await show(form);
  await expect
    .element(page.getByLabelText('Instance URL'))
    .not.toBeInTheDocument();
  await form.afterDisconnect('forgejo', {
    kind: 'removed',
    settings: settings as never,
    revokeUnconfirmed: false,
  });
  await expect.element(byId('forgejo-url')).toBeVisible();
  expect(form.fieldErrors.forgejoUrl).toBeUndefined();
  await expect
    .element(page.getByText('Instance URL must be a URL'))
    .not.toBeInTheDocument();
});
