import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Settings from '../routes/(app)/settings/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';
import FIXTURE from './settings-page.fixture.json';

// Connections keeps its Save, but the bar shows only while a Connections field
// differs from what is saved, names those fields, and offers Discard (#6206).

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
  if (path === '/api/v1/settings') return json(stored);
  if (path === '/api/v1/settings/theme' && method === 'PUT') return json({});
  if (path === '/api/v1/settings/timezone' && method === 'PUT') return json({});
  if (path === '/api/v1/tokens') return json([]);
  const answers = FIXTURE.answers as Record<string, unknown>;
  if (method === 'GET' && path in answers) return json(answers[path]);
  unstubbed.push(`${method} ${path}`);
  return json({ error: 'not stubbed' }, 404);
}

async function open(group = 'behaviour') {
  stored = { ...FIXTURE.answers['/api/v1/settings'] };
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
  const screen = await render(Settings);
  await expect
    .poll(() => document.querySelector<HTMLInputElement>('#forgejo-url')?.value)
    .toBe('https://forge.example.test');
  return screen;
}

afterEach(() => {
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
  puts = [];
  refuse = null;
  gate = null;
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

const bar = () => document.getElementById('connections-save-bar');
const saveButton = () => document.getElementById('save-connections-button');

test('a clean Connections has no Save bar', async () => {
  await open('connections');
  expect(bar()).toBeNull();
  expect(saveButton()).toBeNull();
});

test('editing a field shows the bar, naming it, with Save and Discard', async () => {
  await open('connections');
  await userEvent.fill(el('#forgejo-url'), 'https://other.example.test');
  await expect.poll(bar).not.toBeNull();
  expect(text('#connections-save-bar')).toContain('Instance URL');
  expect(saveButton()?.textContent?.trim()).toBe('Save');
  expect(el('#discard-connections-button').textContent?.trim()).toBe('Discard');
  await userEvent.fill(el('#forgejo-username'), 'someone-else');
  await expect
    .poll(() => text('#connections-save-bar'))
    .toMatch(/Instance URL.*Forgejo username/s);
});

test('putting the value back hides the bar', async () => {
  await open('connections');
  await userEvent.fill(el('#forgejo-url'), 'https://other.example.test');
  await expect.poll(bar).not.toBeNull();
  await userEvent.fill(el('#forgejo-url'), 'https://forge.example.test');
  await expect.poll(bar).toBeNull();
});

test('Discard puts the saved values back, saves nothing and hides the bar', async () => {
  await open('connections');
  await userEvent.fill(el('#forgejo-url'), 'https://other.example.test');
  await userEvent.fill(el('#forgejo-token'), 'typed-secret');
  await userEvent.click(el('#discard-connections-button'));
  await expect.poll(bar).toBeNull();
  expect(el<HTMLInputElement>('#forgejo-url').value).toBe(
    'https://forge.example.test',
  );
  expect(el<HTMLInputElement>('#forgejo-token').value).toBe('');
  expect(puts).toEqual([]);
});

test('Save sends Connections, says Saved and hides the bar', async () => {
  await open('connections');
  await userEvent.fill(el('#forgejo-url'), 'https://other.example.test');
  await userEvent.click(el('#save-connections-button'));
  await expect.poll(() => puts.length).toBe(1);
  expect(puts[0]).toMatchObject({ forgejoUrl: 'https://other.example.test' });
  await expect.poll(() => text('#connections-status')).toBe('Saved.');
  await expect.poll(bar).toBeNull();
});

test('a refused Save keeps the bar and the typed value', async () => {
  await open('connections');
  refuse = {
    status: 400,
    body: { error: 'forgejoUrl must be a URL', field: 'forgejoUrl' },
  };
  await userEvent.fill(el('#forgejo-url'), 'nope');
  await userEvent.click(el('#save-connections-button'));
  await expect
    .poll(() => el('#connections-status').textContent)
    .toMatch(/Instance URL/);
  expect(bar()).not.toBeNull();
  expect(el<HTMLInputElement>('#forgejo-url').value).toBe('nope');
});

test('the Save bar has no axe violations', async () => {
  await open('connections');
  await userEvent.fill(el('#forgejo-url'), 'https://other.example.test');
  await expect.poll(bar).not.toBeNull();
  const result = await axe.run(el('#connections-save-bar'));
  expect(result.violations).toEqual([]);
});

// The bar unmounts with the edit, so the focused button goes with it: focus
// has to land somewhere stable, not drop to the body (WCAG 2.4.3).
test('Discard by keyboard leaves focus on the field that was edited', async () => {
  await open('connections');
  await userEvent.fill(el('#forgejo-url'), 'https://other.example.test');
  el('#discard-connections-button').focus();
  await userEvent.keyboard('{Enter}');
  await expect.poll(bar).toBeNull();
  expect(document.activeElement).toBe(el('#forgejo-url'));
});

test('a successful Save by keyboard moves focus to the Saved. status', async () => {
  await open('connections');
  await userEvent.fill(el('#forgejo-url'), 'https://other.example.test');
  el('#save-connections-button').focus();
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => text('#connections-status')).toBe('Saved.');
  await expect.poll(bar).toBeNull();
  expect(document.activeElement).toBe(el('#connections-status'));
});

test('a Save with Enter in a field keeps focus in that field', async () => {
  await open('connections');
  await userEvent.fill(el('#forgejo-url'), 'https://other.example.test');
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => text('#connections-status')).toBe('Saved.');
  expect(document.activeElement).toBe(el('#forgejo-url'));
});

test('a refused Save keeps the bar and focus on the refused field', async () => {
  await open('connections');
  refuse = {
    status: 400,
    body: { error: 'forgejoUrl must be a URL', field: 'forgejoUrl' },
  };
  await userEvent.fill(el('#forgejo-url'), 'nope');
  el('#save-connections-button').focus();
  await userEvent.keyboard('{Enter}');
  await expect
    .poll(() => el('#connections-status').textContent)
    .toMatch(/Instance URL/);
  expect(bar()).not.toBeNull();
  await expect.poll(() => document.activeElement).toBe(el('#forgejo-url'));
});

// The tab says which group holds edits, in words, so colour is not the only cue.
const tab = (group: string) => el(`.settings-nav a[href="#${group}"]`);

test('the Connections tab says Unsaved while a field differs, and only then', async () => {
  await open('connections');
  expect(tab('connections').textContent).not.toContain('Unsaved');
  await userEvent.fill(el('#forgejo-url'), 'https://other.example.test');
  await expect.poll(() => tab('connections').textContent).toContain('Unsaved');
  expect(tab('behaviour').textContent).not.toContain('Unsaved');
  await userEvent.click(el('#discard-connections-button'));
  await expect
    .poll(() => tab('connections').textContent)
    .not.toContain('Unsaved');
});

test('the Behaviour tab says Unsaved for a pattern typed but not added', async () => {
  await open('behaviour');
  await userEvent.fill(el('#ignored-pattern'), '^Weekly');
  await expect.poll(() => tab('behaviour').textContent).toContain('Unsaved');
  await userEvent.click(el('#ignored-pattern-field button'));
  await expect
    .poll(() => tab('behaviour').textContent)
    .not.toContain('Unsaved');
});
