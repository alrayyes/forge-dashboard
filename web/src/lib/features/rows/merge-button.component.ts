import { flushSync, tick } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { createTitleHover } from '#lib/title-hover.js';
import { createRowCells, type MergeOffer } from './index.js';
import { type Part, pullRow as row } from './pull-row-fixture.js';

// A row's Merge is drawn by the row from what the board offers, in the
// action bar (last when it is the solid button, #5886), with its confirm step. A kept row keeps it, and the focus goes
// with it from Merge to the confirm step.

const cells = createRowCells({
  ago: (iso) => iso,
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

const wide = { oneLine: false, phone: false };

/** A press that counts itself. */
function open() {
  const pressed = { count: 0 };
  return {
    kind: 'open' as const,
    id: 'merge-arm-x',
    pressed,
    press: () => void pressed.count++,
  };
}

/** The confirm step, with what was done to it. */
function confirming(accept = true) {
  const done = { confirmed: 0, cancelled: 0 };
  return {
    kind: 'confirm' as const,
    id: 'merge-confirm-x',
    number: 1,
    armKey: 'merge:github:demo-owner/demo-repo#1',
    elapsedMs: 2500,
    timeoutMs: 8000,
    done,
    confirm: () => {
      done.confirmed++;
      return accept;
    },
    cancel: () => void done.cancelled++,
  };
}

function locked(over: Partial<Extract<MergeOffer, { kind: 'locked' }>> = {}) {
  return {
    kind: 'locked' as const,
    reason: 'Checks are still running.',
    ...over,
  };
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

// A component's own style adds a hash class; it is not what is checked.
const classes = (el: Element) =>
  [...el.children].map((c) => c.className.replace(/ svelte-\w+/g, ''));

afterEach(() => {
  cells.destroy();
  document.body.replaceChildren();
});

test('stands in the action bar, in its group', () => {
  const { draw, find, button } = setup();

  draw(row(1, { mergeAction: open(), built: { actions: [built('other')] } }));

  expect(classes(find('.row-action-bar'))).toEqual([
    'other',
    'row-action-group',
  ]);
  expect(classes(find('.row-action-group'))).toEqual(['row-action']);
  expect(button().type).toBe('button');
  expect(button().id).toBe('merge-arm-x');
  expect(button().textContent).toBe('Merge');
  expect(button().getAttribute('aria-disabled')).toBeNull();
});

test('a live Merge stands last, in the right-hand slot, after what sits beside it (#5886)', () => {
  const { draw, find } = setup();

  draw(
    row(1, {
      mergeAction: open(),
      update: { kind: 'open', press: () => {} },
      built: { actions: [built('rebase')] },
    }),
  );

  expect(classes(find('.row-action-bar'))).toEqual([
    'row-action row-action-update row-action-outlined',
    'rebase',
    'row-action-group',
  ]);
});

test('a locked Merge keeps its place ahead of an outlined Update branch', () => {
  const { draw, find } = setup();

  draw(
    row(1, {
      mergeAction: locked(),
      update: { kind: 'open', press: () => {} },
    }),
  );

  expect(classes(find('.row-action-bar')).at(-1)).toBe(
    'row-action row-action-update row-action-outlined',
  );
});

test('a press tells the board and leaves the focus where it was', async () => {
  const { draw, button } = setup();
  const said = open();
  draw(row(1, { mergeAction: said }));
  button().focus();

  button().click();
  await tick();

  expect(said.pressed.count).toBe(1);
  expect(document.activeElement).toBe(button());
});

test('is the same button after a redraw, with its focus', () => {
  const { draw, button } = setup();
  draw(row(1, { mergeAction: open() }), row(2));
  const held = button();
  held.focus();
  const next = open();

  draw(row(2), row(1, { mergeAction: next }));

  expect(button()).toBe(held);
  expect(document.activeElement).toBe(held);
  held.click();
  expect(next.pressed.count).toBe(1);
});

test('the confirm step is a group of Confirm, Cancel, a hint and the countdown', () => {
  const { draw, find } = setup();

  draw(row(1, { mergeAction: confirming() }));

  const group = find('.row-action-bar > .row-action-group.confirm-group');
  expect(group.getAttribute('role')).toBe('group');
  expect(group.getAttribute('aria-label')).toBe('Confirm merge of #1');
  expect(group.dataset.armKey).toBe('merge:github:demo-owner/demo-repo#1');
  expect(classes(group)).toEqual([
    'row-action confirm',
    'row-action cancel',
    'confirm-hint',
    'confirm-countdown',
  ]);
  const [confirm, cancel, hint, line] = [...group.children] as HTMLElement[];
  expect(confirm.id).toBe('merge-confirm-x');
  expect(confirm.textContent).toBe('Confirm merge?');
  expect(confirm.getAttribute('aria-disabled')).toBeNull();
  expect(cancel.textContent).toBe('Cancel');
  expect((cancel as HTMLButtonElement).type).toBe('button');
  expect([...hint.children].map((part) => part.textContent)).toEqual([
    'Esc or click away to cancel',
    'Tap elsewhere to cancel',
  ]);
  expect(line.getAttribute('aria-hidden')).toBe('true');
  expect(line.style.animationDuration).toBe('8000ms');
  expect(line.style.animationDelay).toBe('-2500ms');
});

test('a press on Merge hands its focus to the confirm step, which Cancel gives back', async () => {
  const { draw, button, find } = setup();
  draw(row(1, { mergeAction: open() }));
  button().click();

  draw(row(1, { mergeAction: confirming() }));
  await tick();

  expect(document.activeElement).toBe(find('#merge-confirm-x'));

  draw(row(1, { mergeAction: open() }));
  await tick();
  // Giving the focus back is the board's, which finds the button by its id.
  expect(find('#merge-arm-x')).not.toBeNull();
});

test('the confirm step does not take the focus from elsewhere', async () => {
  const { draw, find } = setup();
  const other = document.createElement('input');
  document.body.appendChild(other);
  draw(row(1, { mergeAction: open() }));
  other.focus();

  draw(row(1, { mergeAction: confirming() }));
  await tick();

  expect(document.activeElement).toBe(other);
  expect(find('#merge-confirm-x')).not.toBeNull();
});

test('Confirm says Merging and is sent once; Cancel tells the board', async () => {
  const { draw, find } = setup();
  const step = confirming();
  draw(row(1, { mergeAction: step }));
  const confirm = find('#merge-confirm-x') as HTMLButtonElement;
  confirm.focus();

  confirm.click();
  await tick();
  confirm.click();

  expect(step.done.confirmed).toBe(1);
  expect(confirm.textContent).toBe('Merging…');
  expect(confirm.getAttribute('aria-disabled')).toBe('true');
  expect(confirm.disabled).toBe(false);
  expect(document.activeElement).toBe(confirm);

  find('.cancel').click();
  expect(step.done.cancelled).toBe(1);
});

test('a Confirm the board does not take stays Confirm', async () => {
  const { draw, find } = setup();
  const step = confirming(false);
  draw(row(1, { mergeAction: step }));
  const confirm = find('#merge-confirm-x') as HTMLButtonElement;

  confirm.click();
  await tick();

  expect(confirm.textContent).toBe('Confirm merge?');
  expect(confirm.getAttribute('aria-disabled')).toBeNull();
});

test('a merge on its way is one pending button', () => {
  const { draw, find } = setup();

  draw(row(1, { mergeAction: { kind: 'merging', id: 'merge-confirm-x' } }));

  const group = find('.row-action-bar > .row-action-group');
  expect(group.className).toBe('row-action-group');
  expect(classes(group)).toEqual(['row-action confirm']);
  const confirm = group.firstElementChild as HTMLButtonElement;
  expect(confirm.id).toBe('merge-confirm-x');
  expect(confirm.textContent).toBe('Merging…');
  expect(confirm.getAttribute('aria-disabled')).toBe('true');
});

test('a locked one stays reachable, with its reason behind an info button', () => {
  const { draw, find, button } = setup();

  draw(row(1, { mergeAction: locked() }));

  const wrap = find('.row-action-bar > .row-action-locked');
  expect(classes(wrap)).toEqual([
    'row-action',
    'row-action-reason-text',
    'info',
  ]);
  expect(button().textContent).toBe('Merge');
  expect(button().type).toBe('button');
  expect(button().disabled).toBe(false);
  expect(button().getAttribute('aria-disabled')).toBe('true');
  const reason = find('.row-action-reason-text');
  expect(button().getAttribute('aria-describedby')).toBe(reason.id);
  expect(reason.id).not.toBe('');
  expect(reason.textContent).toBe('Checks are still running.');
  expect(find('.row-action-locked-hint')).toBeNull();
  expect(find('[role="tooltip"]')).toBeNull();
  const info = find('button.info-button');
  expect(info.getAttribute('aria-label')).toBe('Why Merge is locked');
  expect(info.getAttribute('aria-expanded')).toBe('false');
  expect(find('[role="status"]').textContent?.trim()).toBe('');
  info.click();
  flushSync();
  expect(info.getAttribute('aria-expanded')).toBe('true');
  expect(find('[role="status"]').textContent).toContain(
    'Checks are still running.',
  );
});

test('hovering a locked one opens nothing', () => {
  const { draw, find } = setup();

  draw(row(1, { mergeAction: locked() }));
  find('.row-action-locked').dispatchEvent(
    new MouseEvent('mouseover', { bubbles: true }),
  );
  flushSync();

  expect(find('button.info-button').getAttribute('aria-expanded')).toBe(
    'false',
  );
});

test('a locked one prints its reason, and what happens next, beside it', () => {
  const { draw, find, button } = setup();

  draw(row(1, { mergeAction: locked({ note: 'It tries again by itself.' }) }));

  const wrap = find('.row-action-bar > .row-action-locked');
  expect(wrap.className).toBe('row-action-locked row-action-locked-visible');
  expect(classes(wrap)).toEqual(['row-action', 'row-action-note']);
  const note = find('.row-action-note');
  expect(button().getAttribute('aria-describedby')).toBe(note.id);
  expect(classes(note)).toEqual([
    'row-action-note-reason',
    'row-action-note-next',
  ]);
  expect(note.textContent).toBe(
    'Checks are still running.It tries again by itself.',
  );
});

test('a locked one with an empty note prints the reason alone', () => {
  const { draw, find } = setup();

  draw(row(1, { mergeAction: locked({ note: '' }) }));

  expect(classes(find('.row-action-note'))).toEqual(['row-action-note-reason']);
});

test('a locked one the row already explains points at that', () => {
  const { draw, find, button } = setup();

  draw(row(1, { mergeAction: locked({ describedBy: 'status-area-1' }) }));

  expect(classes(find('.row-action-bar > .row-action-locked'))).toEqual([
    'row-action',
  ]);
  expect(button().getAttribute('aria-describedby')).toBe('status-area-1');
  expect(button().getAttribute('aria-disabled')).toBe('true');
});

test('a locked one that can be tried again is a live Retry', () => {
  const { draw, find, button } = setup();
  let retried = 0;

  draw(row(1, { mergeAction: locked({ retry: () => retried++ }) }));
  button().click();

  expect(retried).toBe(1);
  expect(button().textContent).toBe('Retry');
  expect(button().getAttribute('aria-disabled')).toBeNull();
  expect(button().getAttribute('aria-describedby')).toBe(
    find('.row-action-reason-text').id,
  );
});

test('a wait is its words, not a button', () => {
  const { draw, find, button } = setup();

  draw(row(1, { mergeAction: { kind: 'wait', words: 'Waiting for CI' } }));

  expect(find('.row-action-bar > .merge-wait').textContent).toBe(
    'Waiting for CI',
  );
  expect(button()).toBeNull();
});

test('goes, and its bar with it, when nothing is offered', () => {
  const { draw, find, button } = setup();
  draw(row(1, { mergeAction: open() }));

  draw(row(1));

  expect(button()).toBeNull();
  expect(find('.row-action-bar')).toBeNull();
});

test('the confirm step names the method, with the number in its name', () => {
  const { draw, find } = setup();

  draw(
    row(1, { mergeAction: { ...confirming(), action: 'Squash and merge' } }),
  );

  const confirm = find('#merge-confirm-x');
  expect(confirm.textContent).toBe('Squash and merge');
  expect(confirm.getAttribute('aria-label')).toBe('Squash and merge #1');
  expect(confirm.getAttribute('aria-describedby')).toBeNull();
});

test('an unknown method leaves the confirm step as it was', () => {
  const { draw, find } = setup();

  draw(row(1, { mergeAction: confirming() }));

  const confirm = find('#merge-confirm-x');
  expect(confirm.textContent).toBe('Confirm merge?');
  expect(confirm.getAttribute('aria-label')).toBeNull();
});

test('a branch that will be deleted is said, and read with the button', () => {
  const { draw, find } = setup();

  draw(row(1, { mergeAction: { ...confirming(), deletesBranch: true } }));

  const confirm = find('#merge-confirm-x');
  const note = document.getElementById(
    confirm.getAttribute('aria-describedby') ?? '',
  );
  expect(note?.textContent).toBe('Deletes the branch');
});

test('a merge on its way drops the method from the button name', async () => {
  const { draw, find } = setup();
  draw(
    row(1, { mergeAction: { ...confirming(), action: 'Squash and merge' } }),
  );
  const confirm = find('#merge-confirm-x');

  confirm.click();
  await tick();

  expect(confirm.textContent).toBe('Merging…');
  expect(confirm.getAttribute('aria-label')).toBeNull();
});
