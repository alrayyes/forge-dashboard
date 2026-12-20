import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { NeedsYou, type SecretAlert } from './index.js';

// The card above the default branches that lists what needs the person.

const mounted: ReturnType<typeof mount>[] = [];

const alert = (
  number: number,
  over: Partial<SecretAlert> = {},
): SecretAlert => ({
  forge: 'github',
  fullName: `acme/repo-${number}`,
  number,
  secretType: 'Example API Token',
  validity: 'active',
  createdAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
  url: `https://forge.example/acme/repo-${number}/alerts/1`,
  ...over,
});

function draw(alerts: SecretAlert[]) {
  const el = document.body.appendChild(document.createElement('main'));
  mounted.push(
    mount(NeedsYou, { target: el, props: { alerts, ago: () => '2h ago' } }),
  );
  flushSync();
  return el;
}

const titles = (el: Element) =>
  [...el.querySelectorAll('li strong')].map((n) => n.textContent);

afterEach(async () => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
  await page.viewport(1280, 800);
});

test('draws nothing where nothing needs the person', () => {
  const el = draw([]);

  expect(el.textContent).toBe('');
  expect(el.querySelector('section')).toBeNull();
});

test('a line names the repository, the secret, what to do and its age', () => {
  const el = draw([alert(1)]);

  const line = el.querySelector('li')?.textContent?.replace(/\s+/g, ' ');
  expect(titles(el)).toEqual(['Leaked secret in acme/repo-1.']);
  expect(line).toContain(
    'Example API Token. It still works. Revoke it where it was issued, then close the alert.',
  );
  expect(line).toContain('2h ago');
  const show = el.querySelector('a');
  expect(show?.getAttribute('href')).toBe(
    'https://forge.example/acme/repo-1/alerts/1',
  );
  expect(show?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
    'Show the leaked secret in acme/repo-1',
  );
});

for (const [validity, words] of [
  ['inactive', 'It no longer works.'],
  ['unknown', "We couldn't check if it still works."],
] as const)
  test(`says so when the secret is ${validity}`, () => {
    const el = draw([alert(1, { validity })]);

    expect(el.textContent).toContain(words);
  });

test('keeps three lines, then shows the rest and hides them again', async () => {
  const el = draw([1, 2, 3, 4, 5].map((n) => alert(n)));
  expect(titles(el)).toHaveLength(3);

  await page.getByRole('button', { name: 'Show 2 more' }).click();
  expect(titles(el)).toHaveLength(5);

  await page.getByRole('button', { name: 'Show fewer' }).click();
  expect(titles(el)).toHaveLength(3);
});

test('keeps two lines on a phone, with a target a finger can hit', async () => {
  await page.viewport(390, 800);
  const el = draw([1, 2, 3].map((n) => alert(n)));

  expect(titles(el)).toHaveLength(2);
  await expect
    .element(page.getByRole('button', { name: 'Show 1 more' }))
    .toBeVisible();
  for (const target of el.querySelectorAll('a, button')) {
    expect(target.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
});

for (const theme of ['light', 'dark'])
  test(`passes axe in the ${theme} theme`, async () => {
    document.documentElement.setAttribute('data-theme', theme);
    draw([1, 2, 3, 4].map((n) => alert(n)));

    const found = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });

    expect(found.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
