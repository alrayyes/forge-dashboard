import { createRawSnippet } from 'svelte';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from './data/forges';
import ForgeMark from './ForgeMark.svelte';

// The forge's logo beside a button's label (#5198). The label already names
// the link, so the mark is decoration: hidden from a screen reader and drawn
// in the text colour.

beforeEach(() =>
  registerForgeCapabilities([
    { forge: 'github', capabilities: { brandMark: 'github' } },
    { forge: 'forgejo', capabilities: { brandMark: 'forgejo' } },
    { forge: 'plain', capabilities: { brandMark: null } },
  ]),
);
afterEach(resetForgeCapabilities);

const mark = () => document.querySelector<SVGElement>('svg.forge-mark');

test('a GitHub item gets the GitHub mark', async () => {
  await render(ForgeMark, { forge: 'github' });
  expect(mark()?.dataset.mark).toBe('github');
});

test('a Forgejo item gets the Forgejo mark', async () => {
  await render(ForgeMark, { forge: 'forgejo' });
  expect(mark()?.dataset.mark).toBe('forgejo');
});

test('a forge with no mark shows nothing', async () => {
  await render(ForgeMark, { forge: 'plain' });
  expect(mark()).toBeNull();
});

test('a forge nobody described shows nothing', async () => {
  await render(ForgeMark, { forge: 'unheard-of' });
  expect(mark()).toBeNull();
});

test('a slug it has no drawing for shows nothing', async () => {
  registerForgeCapabilities([
    { forge: 'gitea', capabilities: { brandMark: 'gitea' } },
  ]);
  await render(ForgeMark, { forge: 'gitea' });
  expect(mark()).toBeNull();
});

test('the mark is hidden from a screen reader', async () => {
  await render(ForgeMark, { forge: 'github' });
  expect(mark()?.getAttribute('aria-hidden')).toBe('true');
});

test('the mark takes the text colour', async () => {
  await render(ForgeMark, { forge: 'github' });
  expect(mark()?.getAttribute('fill')).toBe('currentColor');
});

test('a forge with no mark shows the fallback it was given', async () => {
  await render(ForgeMark, {
    forge: 'plain',
    children: createRawSnippet(() => ({
      render: () => '<i data-testid="fallback"></i>',
    })),
  });
  expect(document.querySelector('[data-testid="fallback"]')).not.toBeNull();
});

test('a forge with a mark hides the fallback', async () => {
  await render(ForgeMark, {
    forge: 'github',
    children: createRawSnippet(() => ({
      render: () => '<i data-testid="fallback"></i>',
    })),
  });
  expect(document.querySelector('[data-testid="fallback"]')).toBeNull();
});
