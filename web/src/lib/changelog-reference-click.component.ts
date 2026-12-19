import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Changelog from '../routes/(app)/changelog/+page.svelte';

// #6149: a plain click or tap on a number opens the dialog whether or not the
// forge has answered yet. It used to follow the link until the lookup, started
// on hover or focus, was in.
const FORGE = 'https://github.com/alrayyes/forge-dashboard';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

let answer: (response: Response) => void;
let followed: boolean[];

// Runs after the page's own handler: records whether the click was left to the
// browser, then stops it so the test frame opens no tab.
const watch = (event: MouseEvent) => {
  followed.push(!event.defaultPrevented);
  event.preventDefault();
};

beforeEach(() => {
  followed = [];
  const lookup = new Promise<Response>((resolve) => {
    answer = resolve;
  });
  vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
    if (String(input).startsWith('/changelog.json'))
      return json({
        releases: [
          {
            version: '9.9.9',
            date: '2026-10-05',
            url: `${FORGE}/releases/tag/v9.9.9`,
            notes: `* fix it ([#12](${FORGE}/issues/12)) and #14`,
          },
        ],
      });
    return (await lookup).clone();
  });
  document.addEventListener('click', watch);
});

afterEach(() => {
  document.removeEventListener('click', watch);
  vi.restoreAllMocks();
});

test('a click before the forge has answered opens the dialog, loading', async () => {
  const screen = await render(Changelog);
  const ref = screen.getByRole('link', { name: /^#12/ });

  await ref.click();

  expect(followed).toEqual([false]);
  const dialog = screen.getByRole('dialog', { name: /^Issue details/ });
  await expect.element(dialog).toBeVisible();
  await expect.element(dialog.getByText('Loading details')).toBeInTheDocument();

  await dialog.getByRole('button', { name: /close/i }).click();
  await expect.element(ref).toHaveFocus();
});

test('a number the forge cannot answer for says so and offers the forge', async () => {
  const screen = await render(Changelog);
  answer(json({ error: 'Not found on the forge.' }, 404));

  await screen.getByRole('link', { name: /^#14/ }).click();

  const dialog = screen.getByRole('dialog', { name: /^Issue details/ });
  await expect.element(dialog.getByRole('alert')).toBeVisible();
  await expect
    .element(dialog.getByRole('link', { name: /opens in a new tab/i }))
    .toHaveAttribute('href', `${FORGE}/issues/14`);
});

test('a modified click is left to the browser', async () => {
  const screen = await render(Changelog);

  await screen
    .getByRole('link', { name: /^#12/ })
    .click({ modifiers: ['ControlOrMeta'] });

  expect(followed).toEqual([true]);
});
