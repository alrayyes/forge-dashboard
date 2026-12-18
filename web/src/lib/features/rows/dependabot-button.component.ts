import { flushSync, tick } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { createTitleHover } from '#lib/title-hover.js';
import { createRowCells, type DependabotOffer } from './index.js';
import { type Part, pullRow as row } from './pull-row-fixture.js';

// A row's Dependabot control, the Rebase button with Recreate in a menu behind
// it, or the confirm step that stands in for both, is drawn by the row from
// what the board offers: in the action bar, or in the status block where it
// clears the warning. A kept row keeps it, so a redraw leaves focus alone.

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
  stacked: false,
  earlier: null,
};

/** A request that records the buttons it was pressed from. */
function open(action: 'rebase' | 'recreate' = 'rebase') {
  const pressed: HTMLButtonElement[] = [];
  return {
    kind: 'open' as const,
    action,
    id: action === 'rebase' ? 'dependabot-rebase-x' : 'recreate-item-x',
    label: `Dependabot: ${action === 'rebase' ? 'Rebase' : 'Recreate'}`,
    pressedLabel: action === 'rebase' ? 'Rebase requested' : undefined,
    pressed,
    press: (button: HTMLButtonElement) => void pressed.push(button),
  };
}

function locked(over: { printed?: boolean; describedBy?: string } = {}) {
  return {
    kind: 'locked' as const,
    label: 'Dependabot: Recreate',
    id: 'recreate-item-x',
    reason: 'The token may not write here.',
    ...over,
  };
}

function split(
  main: ReturnType<typeof open> | ReturnType<typeof locked>,
  recreate: ReturnType<typeof open> | ReturnType<typeof locked> | null,
  isOpen = false,
  toggled: string[] = [],
): DependabotOffer {
  return {
    kind: 'split',
    main,
    recreate,
    toggleId: 'recreate-arm-x',
    menuId: 'dependabot-menu-x',
    open: isOpen,
    toggle: () => void toggled.push('toggle'),
  };
}

function confirming() {
  const log: string[] = [];
  const offer: DependabotOffer = {
    kind: 'confirm',
    id: 'recreate-confirm-x',
    noteId: 'recreate-note-x',
    armKey: 'recreate:github:demo#1',
    groupLabel: 'Confirm recreate of #1',
    durationMs: 8000,
    elapsedMs: 2000,
    confirm: (_event, button) => void log.push(`confirm ${button.id}`),
    cancel: () => void log.push('cancel'),
  };
  return { offer, log };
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
  return { el, draw, find };
}

// A component's own style adds a hash class; it is not what is checked.
const classes = (el: Element) =>
  [...el.children].map((c) => c.className.replace(/ svelte-\w+/g, ''));

afterEach(() => {
  cells.destroy();
  document.body.replaceChildren();
});

test('a lone Rebase stands in the action bar between what the board puts there', () => {
  const { draw, find } = setup();

  draw(
    row(1, {
      dependabot: split(open(), null),
      built: { leading: [built('merge')], actions: [built('update')] },
    }),
  );

  expect(classes(find('.row-action-bar'))).toEqual([
    'merge',
    'row-action',
    'update',
  ]);
  const button = find('.row-action-bar > button');
  expect(button.textContent).toBe('Dependabot: Rebase');
  expect(button.id).toBe('dependabot-rebase-x');
  expect(button.dataset.botAction).toBe('rebase');
  expect((button as HTMLButtonElement).type).toBe('button');
  expect(button.getAttribute('aria-disabled')).toBeNull();
});

test('the split button is a bar of Rebase and a toggle, with no menu while shut', () => {
  const { draw, find } = setup();

  draw(row(1, { dependabot: split(open(), open('recreate')) }));

  const group = find('.row-action-bar > .row-action-group.split-button');
  expect(classes(group)).toEqual(['split-button-bar']);
  expect(classes(group.firstElementChild as Element)).toEqual([
    'row-action',
    'row-action split-button-toggle',
  ]);
  const toggle = find('.split-button-toggle');
  expect(toggle.id).toBe('recreate-arm-x');
  expect(toggle.getAttribute('aria-label')).toBe('More Dependabot actions');
  expect(toggle.getAttribute('aria-haspopup')).toBe('menu');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(toggle.getAttribute('aria-controls')).toBe('dependabot-menu-x');
  expect(toggle.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  expect(find('.split-button-menu')).toBeNull();
});

test('the toggle asks the board to open the menu, which holds Recreate', () => {
  const { draw, find } = setup();
  const toggled: string[] = [];
  draw(row(1, { dependabot: split(open(), open('recreate'), false, toggled) }));

  find('.split-button-toggle').click();
  expect(toggled).toEqual(['toggle']);

  const again = open('recreate');
  draw(row(1, { dependabot: split(open(), again, true, toggled) }));

  expect(find('.split-button-toggle').getAttribute('aria-expanded')).toBe(
    'true',
  );
  const menu = find('.split-button > .split-button-menu');
  expect(menu.id).toBe('dependabot-menu-x');
  expect(menu.getAttribute('role')).toBe('menu');
  expect(menu.getAttribute('aria-label')).toBe('More Dependabot actions');
  const item = menu.querySelector('button') as HTMLButtonElement;
  expect(item.textContent).toBe('Dependabot: Recreate');
  expect(item.getAttribute('role')).toBe('menuitem');
  expect(item.id).toBe('recreate-item-x');
  expect(item.dataset.botAction).toBe('recreate');
  item.click();
  expect(again.pressed).toEqual([item]);
});

test('a locked Recreate in the menu says why in print', () => {
  const { draw, find } = setup();

  draw(
    row(1, {
      dependabot: split(open(), locked({ printed: true }), true),
    }),
  );

  const wrap = find('.split-button-menu > .row-action-locked');
  expect(wrap.classList).toContain('row-action-locked-visible');
  const button = wrap.querySelector('button') as HTMLButtonElement;
  expect(button.getAttribute('role')).toBe('menuitem');
  expect(button.id).toBe('recreate-item-x');
  expect(button.getAttribute('aria-disabled')).toBe('true');
  const note = wrap.querySelector('.row-action-note') as HTMLElement;
  expect(button.getAttribute('aria-describedby')).toBe(note.id);
  expect(note.textContent).toBe('The token may not write here.');
});

test('a locked Rebase stays reachable and says why on hover', () => {
  const { draw, find } = setup();

  draw(row(1, { dependabot: split(locked(), null) }));

  const wrap = find('.row-action-bar > .row-action-locked');
  expect(classes(wrap)).toEqual([
    'row-action',
    'row-action-reason-text',
    'info',
  ]);
  const button = wrap.querySelector('button') as HTMLButtonElement;
  expect(button.disabled).toBe(false);
  expect(button.getAttribute('aria-disabled')).toBe('true');
  const reason = find('.row-action-reason-text');
  expect(button.getAttribute('aria-describedby')).toBe(reason.id);
  expect(reason.textContent).toBe('The token may not write here.');
  expect(find('.row-action-locked-hint')).toBeNull();
  expect(find('[role="tooltip"]')).toBeNull();
  const info = find('button.info-button');
  expect(info.getAttribute('aria-label')).toBe(
    'Why Dependabot: Recreate is locked',
  );
  info.click();
  flushSync();
  expect(find('[role="status"]').textContent).toContain(
    'The token may not write here.',
  );
});

test('a locked Rebase beside the menu toggle says why by the info button after it', () => {
  const { draw, find } = setup();

  draw(row(1, { dependabot: split(locked(), open('recreate')) }));

  const bar = find('.split-button-bar');
  expect(classes(bar)).toEqual([
    'row-action-locked',
    'row-action split-button-toggle',
    'row-action-locked split-button-why',
  ]);
  const button = bar.querySelector('button') as HTMLButtonElement;
  const reason = find('.row-action-reason-text');
  expect(button.getAttribute('aria-describedby')).toBe(reason.id);
  expect(reason.textContent).toBe('The token may not write here.');
  expect(find('.row-action-locked-hint')).toBeNull();
  expect(find('[role="tooltip"]')).toBeNull();
  const info = find('button.info-button');
  expect(info.getAttribute('aria-label')).toBe(
    'Why Dependabot: Recreate is locked',
  );
  info.click();
  flushSync();
  expect(find('.split-button-why [role="status"]').textContent).toContain(
    'The token may not write here.',
  );
});

test.each([
  ['the status explains', { describedBy: 'status-1' }],
  ['prints its note', { printed: true }],
])('a locked split Rebase that %s gets no info button', (_name, over) => {
  const { draw, find } = setup();

  draw(row(1, { dependabot: split(locked(over), open('recreate')) }));

  expect(find('.split-button-bar .info')).toBeNull();
  expect(find('.split-button-why')).toBeNull();
});

test('a locked Rebase that prints its note gets no info button', () => {
  const { draw, find } = setup();

  draw(row(1, { dependabot: split(locked({ printed: true }), null) }));

  expect(find('.row-action-bar .info')).toBeNull();
  expect(find('.row-action-bar .row-action-note')).not.toBeNull();
});

test('a locked item in the menu prints its reason with no info button or bubble', () => {
  const { draw, find } = setup();

  draw(row(1, { dependabot: split(open(), locked(), true) }));

  const wrap = find('.split-button-menu > .row-action-locked');
  expect(wrap.classList).toContain('row-action-locked-visible');
  expect(classes(wrap)).toEqual(['row-action', 'row-action-note']);
  expect(
    wrap.querySelector('.info, [role="tooltip"], .row-action-locked-hint'),
  ).toBeNull();
  const button = wrap.querySelector('button') as HTMLButtonElement;
  expect(button.getAttribute('role')).toBe('menuitem');
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(button.getAttribute('aria-describedby')).toBe(
    (wrap.querySelector('.row-action-note') as HTMLElement).id,
  );
  expect(find('.split-button-menu').querySelectorAll('button')).toHaveLength(1);
});

test('a locked one the row already explains is described by that, and prints nothing', () => {
  const { draw, find } = setup();

  draw(
    row(1, { dependabot: split(locked({ describedBy: 'status-1' }), null) }),
  );

  const wrap = find('.row-action-bar > .row-action-locked');
  expect(classes(wrap)).toEqual(['row-action']);
  expect(wrap.querySelector('button')?.getAttribute('aria-describedby')).toBe(
    'status-1',
  );
});

test('fills the status block where it clears the warning', () => {
  const { draw, find } = setup();

  draw(row(1, { status, dependabotFix: split(open(), open('recreate')) }));

  expect(find('.status-area-fix > .split-button')).not.toBeNull();
  expect(find('.row-action-bar')).toBeNull();
});

test('the confirm step stands in for the whole split button', () => {
  const { draw, find } = setup();
  const { offer, log } = confirming();

  draw(row(1, { dependabot: offer }));

  const group = find('.row-action-bar > .row-action-group.confirm-group');
  expect(group.dataset.armKey).toBe('recreate:github:demo#1');
  expect(group.getAttribute('role')).toBe('group');
  expect(group.getAttribute('aria-label')).toBe('Confirm recreate of #1');
  expect(classes(group)).toEqual([
    'row-action confirm',
    'row-action cancel',
    'confirm-hint',
    'confirm-hint',
    'confirm-countdown',
  ]);
  const confirm = group.children[0] as HTMLButtonElement;
  expect(confirm.id).toBe('recreate-confirm-x');
  expect(confirm.textContent).toBe('Confirm recreate?');
  expect(confirm.getAttribute('aria-describedby')).toBe('recreate-note-x');
  expect(group.children[2].id).toBe('recreate-note-x');
  expect(group.children[2].textContent).toBe(
    'Recreate discards any edits made to this pull request.',
  );
  expect(
    [...group.children[3].children].map((part) => part.textContent),
  ).toEqual(['Esc or click away to cancel', 'Tap elsewhere to cancel']);
  const line = group.children[4] as HTMLElement;
  expect(line.getAttribute('aria-hidden')).toBe('true');
  expect(line.style.animationDuration).toBe('8000ms');
  expect(line.style.animationDelay).toBe('-2000ms');

  confirm.click();
  (group.children[1] as HTMLButtonElement).click();
  expect(log).toEqual(['confirm recreate-confirm-x', 'cancel']);
});

test('is the same button after a redraw, with its focus and new words', () => {
  const { draw, find } = setup();
  draw(row(1, { dependabot: split(open(), null) }), row(2));
  const held = find('.row-action-bar > button');
  held.focus();
  const next = open();

  draw(row(2), row(1, { dependabot: split(next, null) }));

  expect(find('.row-action-bar > button')).toBe(held);
  expect(document.activeElement).toBe(held);
  held.click();
  expect(next.pressed).toEqual([held]);
});

test('a pressed Rebase is said and sent once until the row is drawn again', async () => {
  const { draw, find } = setup();
  const said = open();
  draw(row(1, { dependabot: split(said, null) }));
  const button = () => find('.row-action-bar > button') as HTMLButtonElement;
  button().focus();

  button().click();
  await tick();
  button().click();

  expect(said.pressed).toEqual([button()]);
  expect(button().textContent).toBe('Rebase requested');
  expect(button().getAttribute('aria-disabled')).toBe('true');
  expect(button().disabled).toBe(false);
  expect(document.activeElement).toBe(button());

  draw(row(1, { dependabot: split(open(), null) }));

  expect(button().textContent).toBe('Dependabot: Rebase');
  expect(button().getAttribute('aria-disabled')).toBeNull();
});

test('goes, and its bar with it, when nothing is offered', () => {
  const { draw, find } = setup();
  draw(row(1, { dependabot: split(open(), null) }));

  draw(row(1));

  expect(find('.row-action-bar')).toBeNull();
});
