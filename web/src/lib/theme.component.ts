import { afterEach, beforeEach, expect, test } from 'vitest';
import { applyTheme } from './theme';

// The browser's status bar takes its colour from the theme-color tags
// app.html carries, one per colour scheme. A theme picked in Settings
// overrides the system's scheme, so it has to override the tags too (#6846).

const tags = () =>
  [
    ...document.head.querySelectorAll<HTMLMetaElement>(
      'meta[name="theme-color"]',
    ),
  ].map((tag) => tag.content);

beforeEach(() => {
  for (const [scheme, colour] of [
    ['light', '#eef1f6'],
    ['dark', '#0b0f14'],
  ]) {
    const tag = document.createElement('meta');
    tag.name = 'theme-color';
    tag.media = `(prefers-color-scheme: ${scheme})`;
    tag.content = colour;
    tag.dataset.scheme = scheme;
    tag.dataset.colour = colour;
    document.head.append(tag);
  }
});

afterEach(() => {
  applyTheme('');
  for (const tag of document.head.querySelectorAll('meta[data-scheme]'))
    tag.remove();
});

test('a picked theme colours the status bar in either system scheme', () => {
  applyTheme('dark');
  expect(tags()).toEqual(['#0b0f14', '#0b0f14']);

  applyTheme('light');
  expect(tags()).toEqual(['#eef1f6', '#eef1f6']);
});

test('following the system gives each scheme its own colour back', () => {
  applyTheme('dark');
  applyTheme('');
  expect(tags()).toEqual(['#eef1f6', '#0b0f14']);
});
