import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '../../../lib/data/dashboard-read.svelte.js';
import FIXTURE from '../../../lib/settings-page.fixture.json';
import Settings from './+page.svelte';

// Behaviour saves as it is changed (#6206): each checkbox, Add and Remove on
// the click, the rebase label on blur or Enter, and each save sends only the
// field it changed, since the server keeps the rest (#6205).

const realFetch = window.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );

// What the stubbed server holds, and what each save sent it.
let stored: Record<string, unknown> = {};
let puts: Record<string, unknown>[] = [];
let refuse: { status: number; body: object } | null = null;
let unstubbed: string[] = [];
// Holds each Settings save until released, to type while one is in flight.
let gate: Promise<void> | null = null;
// Holds the Settings read until released, to type before it lands.
let loadGate: Promise<void> | null = null;

function stub(input: RequestInfo | URL, init?: RequestInit) {
  const path = new URL(String(input), window.location.origin).pathname;
  const method = init?.method ?? 'GET';
  if (path === '/api/v1/settings' && method === 'PUT') {
    puts.push(JSON.parse(String(init?.body)));
    const body = puts.at(-1);
    return (gate ?? Promise.resolve()).then(() => {
      if (refuse) return json(refuse.body, refuse.status);
      stored = { ...stored, ...body };
      return json(stored);
    });
  }
  if (path === '/api/v1/settings')
    return (loadGate ?? Promise.resolve()).then(() => json(stored));
  if (path === '/api/v1/settings/theme' && method === 'PUT') return json({});
  if (path === '/api/v1/settings/timezone' && method === 'PUT') return json({});
  if (path === '/api/v1/tokens') return json([]);
  const answers = FIXTURE.answers as Record<string, unknown>;
  if (method === 'GET' && path in answers) return json(answers[path]);
  unstubbed.push(`${method} ${path}`);
  return json({ error: 'not stubbed' }, 404);
}

async function mount(group = 'behaviour', saved: object = {}) {
  stored = { ...FIXTURE.answers['/api/v1/settings'], ...saved };
  window.fetch = stub as typeof fetch;
  history.replaceState(history.state, '', `#${group}`);
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    pullRequests: [],
    issues: [],
    repos: [],
    firstRefreshDone: true,
  } as never);
  return render(Settings);
}

const loaded = () =>
  expect
    .poll(() => document.querySelector<HTMLInputElement>('#forgejo-url')?.value)
    .toBe('https://forge.example.test');

async function open(group = 'behaviour') {
  const screen = await mount(group);
  await loaded();
  return screen;
}

afterEach(() => {
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
  puts = [];
  refuse = null;
  gate = null;
  loadGate = null;
  window.fetch = realFetch;
  resetDashboardRead();
  history.replaceState(history.state, '', window.location.pathname);
});

const el = <T extends HTMLElement>(selector: string) => {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
};
const text = (selector: string) => el(selector).textContent?.trim();

test('Behaviour has no Save button', async () => {
  await open();
  expect(document.getElementById('save-button')).toBeNull();
  expect(document.querySelector('#behaviour .actions')).toBeNull();
});

test('a checkbox saves on the click, sending only itself, and says Saved', async () => {
  await open();
  await userEvent.click(el('input[name="hideDependencyDashboard"]'));
  await expect.poll(() => puts).toEqual([{ hideDependencyDashboard: true }]);
  await expect.poll(() => text('#issues-status')).toBe('Saved.');
  expect(el('#issues-status').getAttribute('role')).toBe('status');
});

test('Add and Remove each save the list on the click', async () => {
  await open();
  await userEvent.fill(el('#ignored-pattern'), '^Weekly');
  await userEvent.click(el('#ignored-pattern-field button'));
  await expect.poll(() => puts).toEqual([{ ignoredTitles: ['^Weekly'] }]);
  await expect.poll(() => text('#issues-status')).toBe('Saved.');
  await userEvent.click(el('#ignored-titles .btn-remove'));
  await expect.poll(() => puts.at(-1)).toEqual({ ignoredTitles: [] });
});

test('Enter in Pattern adds and saves, and does not save Connections', async () => {
  await open();
  await userEvent.fill(el('#ignored-pattern'), '^Weekly');
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => puts).toEqual([{ ignoredTitles: ['^Weekly'] }]);
});

test('Enter in Pattern before the settings load keeps the saved list', async () => {
  let release = () => {};
  loadGate = new Promise<void>((resolve) => (release = resolve));
  await mount('behaviour', { ignoredTitles: ['^Saved'] });
  el('#ignored-pattern').focus();
  await userEvent.keyboard('^Early{Enter}');
  expect(document.querySelectorAll('#ignored-titles li')).toHaveLength(0);
  release();
  await loaded();
  await expect.poll(() => text('#ignored-titles code')).toBe('^Saved');
  // What was typed stays in the field, to add now.
  expect(el<HTMLInputElement>('#ignored-pattern').value).toBe('^Early');
  await userEvent.fill(el('#ignored-pattern'), '^Later');
  await userEvent.keyboard('{Enter}');
  await expect
    .poll(() => puts)
    .toEqual([{ ignoredTitles: ['^Saved', '^Later'] }]);
});

test('a refused pattern is taken back and put in the field', async () => {
  await open();
  refuse = {
    status: 400,
    body: { error: 'ignoredTitles is invalid', field: 'ignoredTitles' },
  };
  await userEvent.fill(el('#ignored-pattern'), '(');
  await userEvent.click(el('#ignored-pattern-field button'));
  await expect.poll(() => puts.length).toBe(1);
  await expect
    .poll(() => el<HTMLInputElement>('#ignored-pattern').value)
    .toBe('(');
  expect(document.querySelectorAll('#ignored-titles li')).toHaveLength(0);
  await expect.poll(() => text('#ignored-titles-error')).toContain('invalid');
});

test('a refused pattern does not overwrite what was typed meanwhile', async () => {
  await open();
  let release = () => {};
  gate = new Promise<void>((resolve) => (release = resolve));
  refuse = {
    status: 400,
    body: { error: 'ignoredTitles is invalid', field: 'ignoredTitles' },
  };
  await userEvent.fill(el('#ignored-pattern'), '(');
  await userEvent.click(el('#ignored-pattern-field button'));
  await expect.poll(() => puts.length).toBe(1);
  await userEvent.fill(el('#ignored-pattern'), '^Mine');
  release();
  await expect.poll(() => text('#ignored-titles-error')).toContain('invalid');
  expect(el<HTMLInputElement>('#ignored-pattern').value).toBe('^Mine');
});

test('a refused checkbox goes back and says it could not save', async () => {
  await open();
  refuse = { status: 500, body: { error: 'could not save settings' } };
  await userEvent.click(el('input[name="hideDependencyDashboard"]'));
  await expect.poll(() => text('#issues-status')).toContain('could not save');
  expect(
    el<HTMLInputElement>('input[name="hideDependencyDashboard"]').checked,
  ).toBe(false);
});

test('the rebase label saves on blur, trimmed, only when it changed', async () => {
  await open();
  const label = el<HTMLInputElement>('#renovate-rebase-label');
  await userEvent.click(label);
  await userEvent.tab();
  expect(puts).toEqual([]);
  await userEvent.fill(label, ' update ');
  await userEvent.tab();
  await expect.poll(() => puts).toEqual([{ botRebaseLabel: 'update' }]);
  await expect.poll(() => text('#renovate-rebase-label-status')).toBe('Saved.');
});

test('Enter in the rebase label saves it once, and not Connections', async () => {
  await open();
  const label = el<HTMLInputElement>('#renovate-rebase-label');
  await userEvent.fill(label, 'update');
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => puts).toEqual([{ botRebaseLabel: 'update' }]);
  await userEvent.tab();
  await new Promise((r) => setTimeout(r, 50));
  expect(puts).toHaveLength(1);
});

test('Connections Save sends no Behaviour field', async () => {
  await open('connections');
  await userEvent.fill(el('#forgejo-url'), 'https://other.example.test');
  await userEvent.click(el('#save-connections-button'));
  await expect.poll(() => puts.length).toBe(1);
  expect(Object.keys(puts[0])).not.toContain('botRebaseLabel');
  expect(Object.keys(puts[0])).not.toContain('ignoredTitles');
  expect(Object.keys(puts[0])).not.toContain('hideDependencyDashboard');
});

test('a Connections Save leaves the rebase label error showing', async () => {
  await open();
  refuse = {
    status: 400,
    body: {
      error: 'botRebaseLabel is invalid',
      field: 'botRebaseLabel',
    },
  };
  await userEvent.fill(el('#renovate-rebase-label'), 'bad label');
  await userEvent.tab();
  await expect
    .poll(() => el('#renovate-rebase-label-error').hasAttribute('hidden'))
    .toBe(false);

  refuse = null;
  window.location.hash = '#connections';
  await expect
    .poll(() => el('#connections').hasAttribute('hidden'))
    .toBe(false);
  await userEvent.fill(el('#forgejo-url'), 'https://other.example.test');
  await userEvent.click(el('#save-connections-button'));
  await expect.poll(() => puts.length).toBe(2);
  await expect.poll(() => text('#connections-status')).toContain('Saved');
  expect(el('#renovate-rebase-label-error').hasAttribute('hidden')).toBe(false);
});

test('Display says Saved after a theme or a time zone', async () => {
  await open('display');
  await userEvent.click(el('input[name="theme"][value="dark"]'));
  await expect.poll(() => text('#theme-status')).toBe('Saved.');
  await userEvent.selectOptions(el('#timezone-select'), 'UTC');
  await expect.poll(() => text('#timezone-status')).toBe('Saved.');
});

test('Behaviour is axe clean after a save', async () => {
  await open();
  await userEvent.click(el('input[name="hideDependencyDashboard"]'));
  await expect.poll(() => text('#issues-status')).toBe('Saved.');
  const result = await axe.run(el('#behaviour'));
  expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
});
