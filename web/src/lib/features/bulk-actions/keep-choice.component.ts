import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { dialogAxe } from '#lib/dialogs/dialog-axe.js';
import RebaseAllDialog from './RebaseAllDialog.svelte';
import UpdateAllDialog from './UpdateAllDialog.svelte';

// "Once, now" or "Keep updating" in the two confirms (#8611): what each choice
// shows, what a save does and what a refused one says.

const mounted: ReturnType<typeof mount>[] = [];

const row = (number: number) => ({
  forge: 'example',
  repo: 'acme/app',
  number,
  title: `Change ${number}`,
});

function offer(ok = true) {
  return { save: vi.fn(async () => ok), done: vi.fn() };
}

function open(kind: 'update' | 'rebase', eligible: number[], keep = offer()) {
  const el = document.body.appendChild(document.createElement('div'));
  const ran = vi.fn();
  if (kind === 'update') {
    const part = mount(UpdateAllDialog, { target: el });
    mounted.push(part);
    flushSync();
    part.open(eligible.map(row), ran, keep);
  } else {
    const part = mount(RebaseAllDialog, { target: el });
    mounted.push(part);
    flushSync();
    part.open(
      { eligible: eligible.map((n) => ({ item: row(n) })), leftOut: [] },
      ran,
      keep,
    );
  }
  flushSync();
  const dialog = el.querySelector('dialog') as HTMLDialogElement;
  const find = <T extends Element = HTMLElement>(selector: string) =>
    el.querySelector(selector) as T;
  return {
    keep,
    ran,
    dialog,
    find,
    radios: () => [
      ...el.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    ],
    labels: () =>
      [...el.querySelectorAll('.keep-mode label')].map((l) =>
        l.textContent?.trim(),
      ),
    title: () => find(`#${kind}-all-title`).textContent?.trim(),
    confirm: () => find<HTMLButtonElement>(`#${kind}-all-confirm`),
    paragraphs: () =>
      [...el.querySelectorAll<HTMLElement>('.keep-text p')].map((p) =>
        p.textContent?.replace(/\s+/g, ' ').trim(),
      ),
    pick: (n: number) => {
      el.querySelectorAll<HTMLInputElement>('input[type="radio"]')[n].click();
      flushSync();
    },
  };
}

// The words the confirm is described by, which a screen reader reads with it.
function described(view: ReturnType<typeof open>) {
  const id = view.confirm().getAttribute('aria-describedby') ?? '';
  const why = view.dialog.querySelector<HTMLElement>(`#${id}`);
  return why?.checkVisibility() ? why.textContent?.trim() : undefined;
}

afterEach(async () => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
  await page.viewport(1280, 720);
});

test('Update all opens on Once, now with the ticked list', () => {
  const view = open('update', [1, 2]);

  expect(view.labels()).toEqual(['Once, now', 'Keep updating']);
  expect(view.radios().map((r) => r.checked)).toEqual([true, false]);
  expect(view.title()).toBe('Update 2 pull requests?');
  expect(view.confirm().textContent?.trim()).toBe('Update 2 pull requests');
  expect(view.find('#update-all-list').hidden).toBe(false);
  expect(view.paragraphs()).toEqual([]);
});

test('Keep updating says what it covers and leaves alone, with no list', () => {
  const view = open('update', [1, 2]);
  view.pick(1);

  expect(view.title()).toBe('Keep pull requests up to date?');
  expect(view.paragraphs()).toEqual([
    'Keeps every pull request on this page up to date, including new ones, whatever the filters show. This includes repositories where Auto-update is off and pull requests you switched off yourself. Drafts, release-please pull requests and ignored repositories are left alone.',
    'Each merge puts the other branches behind, so this can start many CI runs. Turn it off with the Auto-update all switch.',
  ]);
  expect(view.confirm().textContent?.trim()).toBe('Keep updating');
  expect(view.find('#update-all-list').checkVisibility()).toBe(false);
});

test('Keep rebasing says what it asks of the bots', () => {
  const view = open('rebase', [1]);
  expect(view.labels()).toEqual(['Once, now', 'Keep rebasing']);
  view.pick(1);

  expect(view.title()).toBe('Keep bot pull requests rebased?');
  expect(view.paragraphs()).toEqual([
    'Asks Dependabot and Renovate to rebase every bot pull request that falls behind, including new ones, whatever the filters show. This includes repositories where Rebase bots is off and pull requests you switched off yourself.',
    "If a Dependabot pull request's checks fail after a rebase request, Dependabot is asked to recreate it. A Dependabot branch someone else pushed to is updated by the dashboard. Where Dependabot commands aren't available, those pull requests are left alone.",
    'Each merge puts the other branches behind, so this can start many CI runs. Turn it off with the Auto-rebase all switch.',
  ]);
  expect(view.confirm().textContent?.trim()).toBe('Keep rebasing');
  expect(view.find('#rebase-all-list').checkVisibility()).toBe(false);
});

// With nothing to do, the header button is named after the lasting setting
// (#8930), and the dialog it opens uses the same words.
const NOTHING = {
  update: {
    title: 'Auto-update all pull requests?',
    confirm: 'Auto-update all',
  },
  rebase: {
    title: 'Auto-rebase all bot pull requests?',
    confirm: 'Auto-rebase all',
  },
};

test.each([
  [
    'update',
    'Once, now (nothing to update)',
    'Choose Keep updating to turn on Auto-update all.',
  ],
  [
    'rebase',
    'Once, now (nothing to rebase)',
    'Choose Keep rebasing to turn on Auto-rebase all.',
  ],
] as const)(
  'with nothing to %s, nothing is chosen and the button saves nothing',
  (kind, words, why) => {
    const view = open(kind, []);

    expect(view.labels()[0]).toBe(words);
    expect(view.radios()[0].disabled).toBe(true);
    expect(view.radios().map((r) => r.checked)).toEqual([false, false]);
    expect(view.confirm().getAttribute('aria-disabled')).toBe('true');
    expect(described(view)).toBe(why);
    expect(view.title()).toBe(NOTHING[kind].title);
    expect(view.confirm().textContent?.trim()).toBe(NOTHING[kind].confirm);
    expect(view.find(`#${kind}-all-intro`).checkVisibility()).toBe(false);
    view.confirm().click();
    flushSync();
    expect(view.keep.save).not.toHaveBeenCalled();
    expect(view.ran).not.toHaveBeenCalled();
    expect(view.dialog.open).toBe(true);
  },
);

test.each(['update', 'rebase'] as const)(
  '%s: choosing Keep by hand lets the confirm save it',
  async (kind) => {
    const view = open(kind, []);
    view.pick(1);

    expect(view.confirm().getAttribute('aria-disabled')).toBeNull();
    expect(view.confirm().getAttribute('aria-describedby')).toBeNull();
    expect(view.title()).toBe(NOTHING[kind].title);
    expect(view.confirm().textContent?.trim()).toBe(NOTHING[kind].confirm);
    view.confirm().click();
    await vi.waitFor(() => expect(view.keep.done).toHaveBeenCalledOnce());
    expect(view.keep.save).toHaveBeenCalledOnce();
  },
);

test.each(['update', 'rebase'] as const)(
  '%s: a save that holds closes the dialog, then says it is done',
  async (kind) => {
    const view = open(kind, [1]);
    view.pick(1);
    view.confirm().click();

    await vi.waitFor(() => expect(view.keep.done).toHaveBeenCalledOnce());
    expect(view.dialog.open).toBe(false);
    expect(view.ran).not.toHaveBeenCalled();
  },
);

test.each([
  ['update', "Couldn't turn on Auto-update all. It's still off."],
  ['rebase', "Couldn't turn on Auto-rebase all. It's still off."],
] as const)(
  '%s: a refused save keeps the dialog and says so',
  async (kind, words) => {
    const view = open(kind, [1], offer(false));
    view.pick(1);
    view.confirm().click();

    await vi.waitFor(() =>
      expect(view.find('[role="alert"]').textContent?.trim()).toBe(words),
    );
    expect(view.dialog.open).toBe(true);
    expect(view.keep.done).not.toHaveBeenCalled();
    expect(view.confirm().getAttribute('aria-disabled')).toBeNull();
  },
);

test('a second press while the save is out sends nothing', () => {
  const keep = {
    save: vi.fn(() => new Promise<boolean>(() => {})),
    done: vi.fn(),
  };
  const view = open('update', [1], keep);
  view.pick(1);
  view.confirm().click();
  flushSync();
  view.confirm().click();

  expect(keep.save).toHaveBeenCalledOnce();
  expect(view.confirm().getAttribute('aria-disabled')).toBe('true');
});

test('opening again starts on Once, now', () => {
  const view = open('update', [1]);
  view.pick(1);
  view.find('#update-all-cancel').click();
  const part = mounted[0] as unknown as UpdateAllDialog<ReturnType<typeof row>>;
  part.open([row(1)], view.ran, view.keep);
  flushSync();

  expect(view.radios()[0].checked).toBe(true);
});

const SCHEMED = (['update', 'rebase'] as const).flatMap((kind) =>
  (['light', 'dark'] as const).map((scheme) => ({ kind, scheme })),
);

test.each(SCHEMED)(
  '$kind: a refused save is said in the error red, readable in $scheme',
  async ({ kind, scheme }) => {
    document.documentElement.setAttribute('data-theme', scheme);
    const view = open(kind, [1], offer(false));
    view.pick(1);
    view.confirm().click();
    await vi.waitFor(() => view.find('[role="alert"]').textContent);

    const probe = view.dialog.appendChild(document.createElement('span'));
    probe.style.color = 'var(--critical)';
    const red = getComputedStyle(probe).color;
    probe.remove();
    expect(getComputedStyle(view.find('[role="alert"]')).color).toBe(red);

    const axeFor = dialogAxe(() => view.dialog);
    expect(await axeFor.clean()).toEqual([]);
    expect(await axeFor.contrastClean()).toEqual([]);
  },
);

test.each(SCHEMED)(
  '$kind: the radios are drawn for the $scheme theme',
  ({ kind, scheme }) => {
    document.documentElement.setAttribute('data-theme', scheme);
    const view = open(kind, [1]);

    for (const radio of view.radios())
      expect(getComputedStyle(radio).colorScheme).toBe(
        scheme === 'dark' ? 'dark' : 'normal',
      );
  },
);

const CASES = (['update', 'rebase'] as const).flatMap((kind) =>
  (['light', 'dark'] as const).flatMap((scheme) =>
    [320, 390, 768, 1280].map((width) => ({ kind, scheme, width })),
  ),
);

test.each(CASES)(
  'the $kind keep choice is axe clean and fits, $scheme at $width',
  async ({ kind, scheme, width }) => {
    await page.viewport(width, 720);
    document.documentElement.setAttribute('data-theme', scheme);
    const view = open(kind, []);
    const axeFor = dialogAxe(() => view.dialog);
    for (const label of view.dialog.querySelectorAll('.keep-mode label'))
      expect(label.getBoundingClientRect().height).toBeGreaterThanOrEqual(
        width <= 760 ? 44 : 24,
      );
    expect(view.dialog.scrollWidth).toBeLessThanOrEqual(
      view.dialog.clientWidth,
    );

    expect(await axeFor.clean()).toEqual([]);
    expect(await axeFor.contrastClean()).toEqual([]);
  },
);
