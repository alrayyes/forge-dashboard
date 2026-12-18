import { flushSync, tick } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { createTitleHover } from '#lib/title-hover.js';
import {
  createRowCells,
  type DependabotOffer,
  type UpdateBranchOffer,
} from './index.js';
import { type Part, pullRow as row } from './pull-row-fixture.js';

// A row's Update branch is drawn by the row from what the board offers: last in
// the action bar, never in the status block (#6481). A kept
// row keeps it, so a redraw leaves focus alone.

const cells = createRowCells({
  ago: (iso) => iso,
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

const wide = { oneLine: false, phone: false };

const status = {
  id: 'status-1',
  message: 'Behind the base branch',
  fix: true,
  saidOnPhone: false,
  stacked: false,
  earlier: null,
};

/** A request that records the buttons it was pressed from. */
function open() {
  const pressed: HTMLButtonElement[] = [];
  return {
    kind: 'open' as const,
    pressed,
    press: (button: HTMLButtonElement) => void pressed.push(button),
  };
}

function locked(retry?: () => void): UpdateBranchOffer {
  return { kind: 'locked', reason: 'The token may not write here.', retry };
}

function built(name: string) {
  const node = document.createElement('span');
  node.className = name;
  return node;
}

function setup() {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const list = cells.pullList<never>(el);
  const draw = (...parts: Part[]) => list.draw(parts, wide);
  const find = (selector: string, n = 1) =>
    el.querySelector<HTMLElement>(
      `.row[data-pr-key$="#${n}"] ${selector}`,
    ) as HTMLElement;
  const button = (n = 1) => find('.status-cell button.row-action', n);
  return { draw, find, button: button as (n?: number) => HTMLButtonElement };
}

const classes = (el: Element) => [...el.children].map((c) => c.className);

afterEach(() => {
  cells.destroy();
  document.body.replaceChildren();
});

test('stands last in the action bar, after what the board puts there', () => {
  const { draw, find, button } = setup();

  draw(row(1, { update: open(), built: { leading: [built('merge')] } }));

  expect(classes(find('.row-action-bar'))).toEqual([
    'merge',
    'row-action row-action-update',
  ]);
  expect(button().textContent).toBe('Update branch');
  expect(button().type).toBe('button');
  expect(button().getAttribute('aria-disabled')).toBeNull();
});

test('makes the action bar by itself', () => {
  const { draw, find, button } = setup();

  draw(row(1, { update: open() }));

  expect(find('.row-action-bar').firstElementChild).toBe(button());
});

test('leaves the status block words only, the button in the action bar (#6481)', () => {
  const { draw, find, button } = setup();

  draw(row(1, { status, update: open() }));

  expect(find('.status-area .row-action')).toBeNull();
  expect(find('.row-action-bar').contains(button())).toBe(true);
});

test('a pressed request says Queued and is sent once until the row is drawn again', async () => {
  const { draw, button } = setup();
  const said = open();
  draw(row(1, { update: said }));
  button().focus();

  button().click();
  await tick();
  button().click();

  expect(said.pressed).toEqual([button()]);
  expect(button().textContent).toBe('Queued…');
  expect(button().getAttribute('aria-disabled')).toBe('true');
  expect(button().disabled).toBe(false);
  expect(document.activeElement).toBe(button());

  draw(row(1, { update: open() }));

  expect(button().textContent).toBe('Update branch');
  expect(button().getAttribute('aria-disabled')).toBeNull();
});

test('is the same button after a redraw, with its focus', () => {
  const { draw, button } = setup();
  draw(row(1, { update: open() }), row(2));
  const held = button();
  held.focus();
  const next = open();

  draw(row(2), row(1, { update: next }));

  expect(button()).toBe(held);
  expect(document.activeElement).toBe(held);
  held.click();
  expect(next.pressed).toEqual([held]);
});

test('a locked one stays reachable and says why', () => {
  const { draw, find, button } = setup();

  draw(row(1, { update: locked() }));

  const wrap = find('.row-action-bar > .row-action-locked');
  expect(classes(wrap).map((c) => c.replace(/ svelte-\w+/g, ''))).toEqual([
    'row-action',
    'row-action-reason-text',
    'info',
  ]);
  expect(button().textContent).toBe('Update branch');
  expect(button().type).toBe('button');
  expect(button().disabled).toBe(false);
  expect(button().getAttribute('aria-disabled')).toBe('true');
  const reason = find('.row-action-reason-text');
  expect(button().getAttribute('aria-describedby')).toBe(reason.id);
  expect(reason.id).not.toBe('');
  expect(reason.textContent).toBe('The token may not write here.');
  expect(find('.row-action-locked-hint')).toBeNull();
  expect(find('[role="tooltip"]')).toBeNull();
  const info = find('button.info-button');
  expect(info.getAttribute('aria-label')).toBe('Why Update branch is locked');
  info.click();
  flushSync();
  expect(find('[role="status"]').textContent).toContain(
    'The token may not write here.',
  );
});

test('a locked one that can be tried again is a live Retry', () => {
  const { draw, find, button } = setup();
  let retried = 0;

  draw(row(1, { update: locked(() => retried++) }));
  button().click();

  expect(retried).toBe(1);
  expect(button().textContent).toBe('Retry');
  expect(button().getAttribute('aria-disabled')).toBeNull();
  expect(button().getAttribute('aria-describedby')).toBe(
    find('.row-action-reason-text').id,
  );
});

test('one the row already explains is described by those words alone', () => {
  const { draw, find, button } = setup();

  draw(row(1, { update: { kind: 'described', describedBy: 'status-1' } }));

  expect(classes(find('.row-action-locked'))).toEqual(['row-action']);
  expect(button().textContent).toBe('Update branch');
  expect(button().getAttribute('aria-describedby')).toBe('status-1');
  expect(button().getAttribute('aria-disabled')).toBe('true');
});

test('goes, and its bar with it, when nothing is offered', () => {
  const { draw, find, button } = setup();
  draw(row(1, { update: open() }));

  draw(row(1));

  expect(button()).toBeNull();
  expect(find('.row-action-bar')).toBeNull();
});

// One solid per row (#6851): Merge, or the bot's rebase, is the row's one
// solid button when it is live. Update branch is solid only when nothing live
// and solid sits beside it, and outlined otherwise. The colours themselves are
// measured in the browser spec `one-solid-per-row`.
const mergeOpen = { kind: 'open' as const, id: 'merge-arm-1', press: () => {} };
const mergeRetry = {
  kind: 'locked' as const,
  reason: 'Checks are still running.',
  retry: () => {},
};
const mergeGreyed = {
  kind: 'locked' as const,
  reason: 'Checks are still running.',
};
const bot = {
  label: 'Rebase',
  press: () => {},
  pending: false,
};

test.each([
  ['Merge is offered', { mergeAction: mergeOpen }, true],
  ['Merge is a live Retry', { mergeAction: mergeRetry }, true],
  [
    'Merge is the confirm step',
    { mergeAction: { ...mergeOpen, kind: 'merging' as const } },
    true,
  ],
  ['Merge is greyed', { mergeAction: mergeGreyed }, false],
  ['a Renovate rebase is the main button', { renovate: bot }, true],
  [
    'a Renovate rebase is outlined beside the switch',
    { renovate: { ...bot, secondary: true } },
    false,
  ],
  ['a locked Renovate rebase', { renovate: { ...bot, lock: 'no' } }, false],
  ['nothing else is drawn', {}, false],
])('Update branch is outlined when %s: %s', (_name, over, outlined) => {
  const { draw, find } = setup();

  draw(row(1, { update: open(), ...over } as never));

  expect(
    find('.row-action-update').classList.contains('row-action-outlined'),
  ).toBe(outlined);
});

test('a greyed Update branch is not marked outlined', () => {
  const { draw, button } = setup();

  draw(row(1, { update: locked(), mergeAction: mergeOpen }));

  expect(button().classList.contains('row-action-outlined')).toBe(false);
});

// A bot's rebase gives up its fill the same way when a live Merge sits beside
// it, whichever slot draws it. Its chevron toggle is part of the same control.
const rebaseCommand = {
  kind: 'open' as const,
  action: 'rebase' as const,
  id: 'dependabot-rebase-1',
  label: 'Dependabot: Rebase',
  press: () => {},
};
const dependabotMain = (): DependabotOffer => ({
  kind: 'single',
  main: rebaseCommand,
});
const dependabotSplit = (): DependabotOffer => ({
  kind: 'split',
  main: rebaseCommand,
  recreate: {
    kind: 'open',
    action: 'recreate',
    id: 'recreate-item-1',
    label: 'Dependabot: Recreate',
    press: () => {},
  },
  toggleId: 'toggle-1',
  menuId: 'menu-1',
  open: false,
  toggle: () => {},
});
const dependabotConfirm = (): DependabotOffer => ({
  kind: 'confirm',
  id: 'confirm-1',
  noteId: 'note-1',
  armKey: 'k',
  groupLabel: 'Confirm',
  durationMs: 1000,
  elapsedMs: 0,
  confirm: () => {},
  cancel: () => {},
});

const botButtons = (el: HTMLElement) => [
  ...el.querySelectorAll<HTMLElement>(
    '[data-bot-action], [data-focus-slot="renovate-rebase"], .split-button-toggle',
  ),
];

test.each([
  ['a Renovate rebase', { renovate: bot }],
  ['a Dependabot rebase', { dependabot: dependabotMain() }],
  ['a Dependabot split with its chevron', { dependabot: dependabotSplit() }],
  ['a Renovate rebase in the fix slot', { renovateFix: bot, status }],
  [
    'a Dependabot rebase in the fix slot',
    { dependabotFix: dependabotSplit(), status },
  ],
])('%s is outlined beside a live Merge', (_name, over) => {
  const { draw, find } = setup();

  draw(row(1, { mergeAction: mergeOpen, ...over } as never));

  const buttons = botButtons(find('.status-cell'));
  expect(buttons.length).toBeGreaterThan(0);
  for (const b of buttons) {
    expect(b.classList.contains('row-action-outlined'), b.outerHTML).toBe(true);
  }
});

test.each([
  ['a Renovate rebase', { renovate: bot }],
  ['a Dependabot split', { dependabot: dependabotSplit() }],
  [
    'a Dependabot rebase in the fix slot',
    { dependabotFix: dependabotMain(), status },
  ],
])('%s stays solid when no live Merge sits beside it', (_name, over) => {
  const { draw, find } = setup();

  draw(row(1, { mergeAction: mergeGreyed, ...over } as never));

  for (const b of botButtons(find('.status-cell'))) {
    expect(b.classList.contains('row-action-outlined'), b.outerHTML).toBe(
      false,
    );
  }
});

test('the Dependabot confirm step is the warning tint, never outlined', () => {
  const { draw, find } = setup();

  draw(
    row(1, {
      mergeAction: mergeOpen,
      dependabot: dependabotConfirm(),
    } as never),
  );

  for (const b of botButtons(find('.status-cell'))) {
    expect(b.classList.contains('row-action-outlined')).toBe(false);
  }
});
