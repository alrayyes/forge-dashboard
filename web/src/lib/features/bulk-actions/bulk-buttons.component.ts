import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import BulkButtons from './BulkButtons.svelte';
import type { BulkKind } from './bulk-actions';

// The header's bulk buttons: which block each page draws, and what `draw` and
// `summarise` put on them.

const mounted: ReturnType<typeof mount>[] = [];

function render(
  view: 'pulls' | 'bots' | 'releases' | 'issues',
  onpress?: (kind: BulkKind) => void,
) {
  const el = document.body.appendChild(document.createElement('div'));
  const part = mount(BulkButtons, { target: el, props: { view, onpress } });
  mounted.push(part);
  flushSync();
  return { el, part };
}

function draw(view: 'pulls' | 'bots' | 'releases' | 'issues') {
  return render(view).el;
}

const shown = { show: true, label: 'x', pending: false, busy: false };

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

function blocks(el: HTMLElement) {
  return [...el.querySelectorAll('.bulk-action')].map((b) => b.className);
}

test('the pull requests page offers Update all and Rerun failed checks', () => {
  const el = draw('pulls');

  expect(blocks(el)).toEqual([
    'update-all bulk-action',
    'rerun-all bulk-action',
  ]);
  expect(el.querySelector('#update-all-button')?.textContent?.trim()).toBe(
    'Update all',
  );
  expect(el.querySelector('#rerun-all-button')?.textContent?.trim()).toBe(
    'Rerun failed checks',
  );
});

test('the bot page offers Rebase all and Rerun failed checks', () => {
  const el = draw('bots');

  expect(blocks(el)).toEqual([
    'rebase-all bulk-action',
    'rerun-all bulk-action',
  ]);
  expect(el.querySelector('#rebase-all-button')?.textContent?.trim()).toBe(
    'Rebase all',
  );
});

test('the other pages offer none', () => {
  expect(blocks(draw('releases'))).toEqual([]);
  expect(blocks(draw('issues'))).toEqual([]);
});

test('every block starts hidden, until it is drawn', () => {
  const el = draw('bots');

  for (const block of el.querySelectorAll<HTMLElement>('.bulk-action'))
    expect(block.hidden).toBe(true);
});

test('each button is a plain button that says it opens a dialog', () => {
  const el = draw('bots');

  for (const id of ['rebase-all-button', 'rerun-all-button']) {
    const button = el.querySelector<HTMLButtonElement>(`#${id}`);
    expect(button?.type).toBe('button');
    expect(button?.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button?.parentElement?.classList.contains('bulk-action')).toBe(true);
  }
});

test('Rebase all is described by a summary, empty at first', () => {
  const el = draw('bots');
  const summary = el.querySelector('#rebase-all-summary');

  expect(
    el.querySelector('#rebase-all-button')?.getAttribute('aria-describedby'),
  ).toBe('rebase-all-summary');
  expect(summary?.classList.contains('sr-only')).toBe(true);
  expect(summary?.querySelector('p.rebase-all-headline')).not.toBeNull();
  expect(
    summary?.querySelector<HTMLElement>('p.rebase-all-reason')?.hidden,
  ).toBe(true);
  expect(
    el.querySelector('ul.strip-chips.rebase-all-chips.sr-only'),
  ).not.toBeNull();
});

test('all of it sits in one bulk-actions wrapper', () => {
  const el = draw('pulls');

  expect(el.querySelector(':scope > .bulk-actions')?.children.length).toBe(2);
});

test('summarising again replaces the chips, with a glyph where one is given', () => {
  const { el, part } = render('bots');
  const chips = () =>
    [...el.querySelectorAll('.rebase-all-chips > li')].map((li) => [
      li.className,
      li.textContent?.trim(),
    ]);

  part.summarise({
    headline: '',
    reason: '',
    chips: [
      { text: '2 out of date', tone: 'warn', glyph: 'behind' },
      { text: '0 failing' },
    ],
  });
  expect(chips()).toEqual([
    ['strip-chip warn', '2 out of date'],
    ['strip-chip', '0 failing'],
  ]);
  expect(
    el.querySelectorAll('.rebase-all-chips li > svg.attr-icon'),
  ).toHaveLength(1);

  part.summarise({ headline: '', reason: '', chips: [{ text: '1 failing' }] });
  expect(chips()).toEqual([['strip-chip', '1 failing']]);
});

test('drawing a button shows its block, label and state', () => {
  const { el, part } = render('pulls');
  const button = el.querySelector<HTMLButtonElement>('#update-all-button');

  part.draw(
    'update',
    { show: true, label: 'Updating 1 of 2', pending: true, busy: true },
    () => {},
  );

  expect(button?.textContent?.trim()).toBe('Updating 1 of 2');
  expect(button?.parentElement?.hidden).toBe(false);
  expect(button?.getAttribute('aria-disabled')).toBe('true');
  expect(button?.hasAttribute('data-busy')).toBe(true);

  part.draw('update', shown, () => {});
  expect(button?.hasAttribute('aria-disabled')).toBe(false);
  expect(button?.hasAttribute('data-busy')).toBe(false);
});

test('an idle button or switch is marked, so a phone header can stay put', () => {
  const { el, part } = render('pulls');
  const control = () => el.querySelector('#update-all-button');
  part.draw('update', { ...shown, idle: true }, () => {});
  expect(control()?.hasAttribute('data-idle')).toBe(true);
  part.draw('update', { ...shown, idle: true, kept: true }, () => {});
  expect(control()?.hasAttribute('data-idle')).toBe(true);
  part.draw('update', shown, () => {});
  expect(control()?.hasAttribute('data-idle')).toBe(false);
});

test('a press is answered unless the button is pending', () => {
  const pressed: BulkKind[] = [];
  const { el, part } = render('bots', (kind) => pressed.push(kind));
  const button = el.querySelector<HTMLButtonElement>('#rerun-all-button');

  part.draw('rerun', { ...shown, pending: true }, () => {});
  button?.click();
  expect(pressed).toEqual([]);

  part.draw('rerun', shown, () => {});
  button?.click();
  expect(pressed).toEqual(['rerun']);
});

test('focus is moved on only when the block hides under it', () => {
  const { el, part } = render('bots');
  const button = el.querySelector<HTMLButtonElement>('#rebase-all-button');
  let moved = 0;
  const move = () => {
    moved++;
  };

  part.draw('rebase', shown, move);
  button?.focus();
  part.draw('rebase', shown, move);
  expect(moved).toBe(0);

  part.draw('rebase', { ...shown, show: false }, move);
  expect(moved).toBe(1);
  expect(button?.parentElement?.hidden).toBe(true);

  part.draw('rebase', { ...shown, show: false }, move);
  expect(moved).toBe(1);
});

test('the summary fills what Rebase all is described by', () => {
  const { el, part } = render('bots');

  part.summarise({
    headline: '1 of 2 is out of date.',
    reason: 'Why.',
    chips: [{ text: '1 failing', tone: 'bad' }],
  });

  expect(el.querySelector('.rebase-all-headline')?.textContent).toBe(
    '1 of 2 is out of date.',
  );
  const reason = el.querySelector<HTMLElement>('.rebase-all-reason');
  expect(reason?.textContent?.trim()).toBe('Why.');
  expect(reason?.hidden).toBe(false);
  expect(el.querySelector('li.strip-chip.bad')?.textContent?.trim()).toBe(
    '1 failing',
  );
});

// Kept on, a switch stands where the button was (#8611).
test.each([
  ['pulls', 'update', 'Auto-update all'],
  ['bots', 'rebase', 'Auto-rebase all'],
] as const)('on %s a kept page shows the %s switch', (view, kind, name) => {
  const pressed: BulkKind[] = [];
  const { el, part } = render(view, (k) => pressed.push(k));
  part.draw(kind, { ...shown, kept: true }, () => {});

  const control = el.querySelector<HTMLButtonElement>(`#${kind}-all-button`);
  expect(control?.getAttribute('role')).toBe('switch');
  expect(control?.getAttribute('aria-checked')).toBe('true');
  expect(control?.textContent?.trim()).toBe(name);
  control?.click();
  expect(pressed).toEqual([kind]);

  part.draw(
    kind,
    { ...shown, kept: true, busy: true, pending: true },
    () => {},
  );
  const busy = el.querySelector<HTMLButtonElement>(`#${kind}-all-button`);
  expect(busy?.getAttribute('aria-disabled')).toBe('true');
});

test('focus follows from the button to the switch and back', () => {
  const { el, part } = render('pulls');
  const control = () => el.querySelector<HTMLElement>('#update-all-button');
  const unused = () => {
    throw new Error('focus left the block');
  };
  part.draw('update', shown, unused);
  control()?.focus();

  part.draw('update', { ...shown, kept: true }, unused);
  expect(control()?.getAttribute('role')).toBe('switch');
  expect(document.activeElement).toBe(control());

  part.draw('update', shown, unused);
  expect(control()?.hasAttribute('role')).toBe(false);
  expect(document.activeElement).toBe(control());
});

test('focus can be put on whatever stands there', () => {
  const { el, part } = render('bots');
  part.draw('rebase', { ...shown, kept: true }, () => {});
  part.focus('rebase');

  expect(document.activeElement).toBe(el.querySelector('#rebase-all-button'));
});

test.each(
  (['light', 'dark'] as const).flatMap((scheme) =>
    [320, 390, 768, 1280].map((width) => ({ scheme, width })),
  ),
)(
  'the switch is axe clean and fits, $scheme at $width',
  async ({ scheme, width }) => {
    await page.viewport(width, 720);
    document.documentElement.setAttribute('data-theme', scheme);
    const { el, part } = render('pulls');
    el.style.background = 'var(--surface)';
    part.draw('update', { ...shown, kept: true }, () => {});

    const control = el.querySelector('#update-all-button') as HTMLElement;
    expect(control.getBoundingClientRect().height).toBeGreaterThanOrEqual(
      width <= 760 ? 44 : 30,
    );
    const { violations } = await axe.run(el, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth);
    document.documentElement.removeAttribute('data-theme');
    await page.viewport(1280, 720);
  },
);

test('each page says which buttons it has', () => {
  const has = (view: 'pulls' | 'bots' | 'releases') => {
    const { part } = render(view);
    return (['update', 'rebase', 'rerun'] as const).filter((k) => part.has(k));
  };

  expect(has('pulls')).toEqual(['update', 'rerun']);
  expect(has('bots')).toEqual(['rebase', 'rerun']);
  expect(has('releases')).toEqual([]);
});
