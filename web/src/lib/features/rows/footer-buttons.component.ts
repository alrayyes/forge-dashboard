import { tick, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { createFooterButtons } from './footer-buttons.js';
import type { CloseOffer, DependabotOffer, MergeOffer } from './index.js';

// Close has no state of its own to answer a press with, and a press of a
// released build is still heard while any other build is live, so its release
// is seen in the unmount itself.
vi.mock('svelte', async (original) => {
  const svelte = await original<typeof import('svelte')>();
  return { ...svelte, unmount: vi.fn(svelte.unmount) };
});

// The details dialog's footer is built by hand around the controls the row
// draws. Merge, Close and the queue button are the row's components, each put
// in a node the footer places. Each build is kept or let go of once the footer
// knows whether it was used.

function open() {
  const pressed = { count: 0 };
  return {
    kind: 'open' as const,
    id: 'dlg-merge-arm-x',
    pressed,
    press: () => void pressed.count++,
  };
}

function confirming() {
  const done = { confirmed: 0, cancelled: 0 };
  return {
    kind: 'confirm' as const,
    id: 'dlg-merge-confirm-x',
    number: 1,
    armKey: 'merge:github:demo-owner/demo-repo#1',
    elapsedMs: 0,
    timeoutMs: 8000,
    done,
    confirm: () => {
      done.confirmed++;
      return true;
    },
    cancel: () => void done.cancelled++,
  };
}

/** A footer holding `cells`, as the dialog's does. */
function footerOf(...cells: HTMLElement[]) {
  const footer = document.createElement('div');
  footer.append(...cells);
  document.body.appendChild(footer);
  return footer;
}

const other = () => {
  const node = document.createElement('button');
  node.className = 'other';
  return node;
};

afterEach(() => document.body.replaceChildren());

test('draws a Merge button as the row does, in a node of its own', () => {
  const buttons = createFooterButtons();

  const cell = buttons.merge(open());

  expect(cell.className).toBe('row-action-group');
  const button = cell.firstElementChild as HTMLButtonElement;
  expect(button.id).toBe('dlg-merge-arm-x');
  expect(button.textContent).toBe('Merge');
  expect(button.type).toBe('button');
  buttons.destroy();
});

test('a press reaches the board', () => {
  const buttons = createFooterButtons();
  const said = open();
  const cell = buttons.merge(said);
  footerOf(cell);

  (cell.firstElementChild as HTMLButtonElement).click();

  expect(said.pressed.count).toBe(1);
  buttons.destroy();
});

test('draws the confirm step, whose Confirm and Cancel reach the board', async () => {
  const buttons = createFooterButtons();
  const step = confirming();
  const cell = buttons.merge(step);
  footerOf(cell);

  expect(cell.className).toBe('row-action-group confirm-group');
  const [confirm, cancel] = [...cell.children] as HTMLButtonElement[];
  confirm.click();
  cancel.click();
  await tick();

  expect(step.done).toEqual({ confirmed: 1, cancelled: 1 });
  expect(confirm.textContent).toBe('Merging…');
  buttons.destroy();
});

test('draws a locked one with its reason printed beside it', () => {
  const buttons = createFooterButtons();
  const locked: MergeOffer = { kind: 'locked', reason: 'Not yet.', note: '' };

  const cell = buttons.merge(locked);

  expect(cell.className).toBe('row-action-locked row-action-locked-visible');
  expect(cell.querySelector('.row-action-note-reason')?.textContent).toBe(
    'Not yet.',
  );
  buttons.destroy();
});

test('a locked one with no note of its own still prints its reason', () => {
  const buttons = createFooterButtons();
  const bare: MergeOffer = { kind: 'locked', reason: 'Not yet.' };
  const described: MergeOffer = {
    kind: 'locked',
    reason: 'Behind.',
    describedBy: 'status-1',
  };

  const cell = buttons.merge(bare);
  const other = buttons.merge(described);

  expect(cell.className).toBe('row-action-locked row-action-locked-visible');
  expect(cell.querySelector('.row-action-note-reason')?.textContent).toBe(
    'Not yet.',
  );
  expect(other.className).not.toContain('row-action-locked-visible');
  buttons.destroy();
});

test('a build that was used stays, and the one it replaces goes', async () => {
  const buttons = createFooterButtons();
  const first = buttons.merge(open());
  const footer = footerOf(other(), first);
  buttons.settle(true);

  const second = buttons.merge(confirming());
  footer.replaceChildren(other(), second);
  buttons.settle(true);
  await tick();

  expect(footer.children.length).toBe(2);
  expect(footer.lastElementChild).toBe(second);
  expect(second.className).toBe('row-action-group confirm-group');
  buttons.destroy();
});

test('a build that was not used is let go of, and the footer is left alone', async () => {
  const buttons = createFooterButtons();
  const first = buttons.merge(open());
  const footer = footerOf(first, other());
  buttons.settle(true);

  buttons.merge(open());
  buttons.settle(false);
  await tick();

  expect(footer.firstElementChild).toBe(first);
  expect(footer.children.length).toBe(2);
  expect((first.firstElementChild as HTMLElement).id).toBe('dlg-merge-arm-x');
  buttons.destroy();
});

test('letting go of a build leaves its neighbours in the footer', () => {
  const buttons = createFooterButtons();
  const footer = footerOf();
  footer.append(other(), buttons.merge(open()), other());
  buttons.settle(true);

  buttons.destroy();

  expect(footer.querySelectorAll('.other').length).toBe(2);
});

// Svelte leaves a released build's nodes where they are. What it takes away is
// the reaction: a pressed Confirm says Merging only while the build is live.

/** Presses the Confirm of a build and says whether it answered. */
async function answers(cell: HTMLElement) {
  (cell.firstElementChild as HTMLButtonElement).click();
  await tick();
  return (cell.firstElementChild as HTMLElement).textContent === 'Merging…';
}

test('a live build reacts to a press', async () => {
  const buttons = createFooterButtons();
  const cell = buttons.merge(confirming());
  footerOf(cell);
  buttons.settle(true);

  expect(await answers(cell)).toBe(true);
  buttons.destroy();
});

test('a build the footer replaced no longer reacts', async () => {
  const buttons = createFooterButtons();
  const first = buttons.merge(confirming());
  footerOf(first);
  buttons.settle(true);

  buttons.merge(confirming());
  buttons.settle(true);

  expect(await answers(first)).toBe(false);
  buttons.destroy();
});

test('a build that was not used no longer reacts', async () => {
  const buttons = createFooterButtons();
  const unused = buttons.merge(confirming());
  footerOf(unused);

  buttons.settle(false);

  expect(await answers(unused)).toBe(false);
});

test('destroy lets go of what the footer shows', async () => {
  const buttons = createFooterButtons();
  const cell = buttons.merge(confirming());
  footerOf(cell);
  buttons.settle(true);

  buttons.destroy();

  expect(await answers(cell)).toBe(false);
});

test('destroy lets go of a build not yet settled', async () => {
  const buttons = createFooterButtons();
  const cell = buttons.merge(confirming());
  footerOf(cell);

  buttons.destroy();

  expect(await answers(cell)).toBe(false);
});

// Close and the queue button are drawn the same way, from the row's offer.

function closing() {
  const pressed: HTMLButtonElement[] = [];
  return {
    kind: 'open' as const,
    id: 'dlg-close-arm-x',
    pressed,
    press: (button: HTMLButtonElement) => void pressed.push(button),
  };
}

function queueing(label = 'Queue update for 10:00') {
  const sent: ((took: boolean) => void)[] = [];
  return {
    label,
    sent,
    send: () => new Promise<boolean>((answer) => sent.push(answer)),
  };
}

test('draws a Close button as the row does, in a node of its own', () => {
  const buttons = createFooterButtons();

  const cell = buttons.close(closing());

  expect(cell.className).toBe('row-action-group close-group');
  const button = cell.firstElementChild as HTMLButtonElement;
  expect(button.id).toBe('dlg-close-arm-x');
  expect(button.type).toBe('button');
  expect(button.className).toBe('row-action close');
  expect(button.textContent).toBe('Close pull request');
  expect(button.querySelectorAll('svg circle,svg path')).toHaveLength(6);
  buttons.destroy();
});

test('a press of Close hands the board its button', () => {
  const buttons = createFooterButtons();
  const said = closing();
  const cell = buttons.close(said);
  footerOf(cell);

  (cell.firstElementChild as HTMLButtonElement).click();

  expect(said.pressed).toEqual([cell.firstElementChild]);
  buttons.destroy();
});

test('a locked Close prints its reason beside it, and Retry reaches the board', () => {
  const buttons = createFooterButtons();
  let retried = 0;
  const offer: CloseOffer = {
    kind: 'locked',
    reason: 'Slow down.',
    note: '',
    retry: () => void retried++,
  };

  const cell = buttons.close(offer);
  footerOf(cell);

  expect(cell.className).toBe(
    'row-action-locked row-action-locked-visible close-group',
  );
  const button = cell.firstElementChild as HTMLButtonElement;
  expect(button.textContent).toBe('Retry');
  expect(cell.querySelector('.row-action-note-reason')?.textContent).toBe(
    'Slow down.',
  );
  expect(cell.querySelector('.row-action-note-next')).toBeNull();
  expect(button.getAttribute('aria-describedby')).toBe(
    cell.querySelector('.row-action-note')?.id,
  );
  button.click();
  expect(retried).toBe(1);
  buttons.destroy();
});

test('a locked Close with no note prints its reason, with no info button', () => {
  const buttons = createFooterButtons();

  const cell = buttons.close({ kind: 'locked', reason: 'Not now.' });

  expect(cell.className).toBe(
    'row-action-locked row-action-locked-visible close-group',
  );
  expect(cell.querySelector('.row-action-note-reason')?.textContent).toBe(
    'Not now.',
  );
  expect(cell.querySelector('.info, [role="tooltip"]')).toBeNull();
  expect(cell.firstElementChild?.getAttribute('aria-disabled')).toBe('true');
  buttons.destroy();
});

test('draws the queue button as the row does, in its focus slot', () => {
  const buttons = createFooterButtons();

  const button = buttons.queue(queueing());

  expect(button.tagName).toBe('BUTTON');
  expect(button.type).toBe('button');
  expect(button.className).toBe('row-action');
  expect(button.textContent?.trim()).toBe('Queue update for 10:00');
  expect(button.dataset.focusSlot).toBe('queued-action');
  expect(button.getAttribute('aria-disabled')).toBeNull();
  buttons.destroy();
});

test('a queue press asks once, and a refusal frees the button', async () => {
  const buttons = createFooterButtons();
  const asked = queueing();
  const button = buttons.queue(asked);
  footerOf(button);

  button.click();
  await tick();
  button.click();
  await tick();

  expect(asked.sent).toHaveLength(1);
  expect(button.getAttribute('aria-disabled')).toBe('true');
  asked.sent[0](false);
  await Promise.resolve();
  await tick();
  expect(button.getAttribute('aria-disabled')).toBeNull();
  buttons.destroy();
});

test('an accepted queue press holds the button until the footer is drawn again', async () => {
  const buttons = createFooterButtons();
  const asked = queueing();
  const button = buttons.queue(asked);
  footerOf(button);

  button.click();
  await tick();
  asked.sent[0](true);
  await Promise.resolve();
  await tick();

  expect(button.getAttribute('aria-disabled')).toBe('true');
  buttons.destroy();
});

/** Presses the queue button of a build and says whether it answered. */
async function asks(button: HTMLButtonElement) {
  button.click();
  await tick();
  return button.getAttribute('aria-disabled') === 'true';
}

/** How many builds have been unmounted since `since` was taken. */
const unmounted = (since: number) =>
  vi.mocked(unmount).mock.calls.length - since;
const mark = () => vi.mocked(unmount).mock.calls.length;

test('a live Close and queue button react, and are not unmounted', async () => {
  const buttons = createFooterButtons();
  const said = closing();
  const cell = buttons.close(said);
  const queue = buttons.queue(queueing());
  footerOf(cell, queue);
  const before = mark();
  buttons.settle(true);

  (cell.firstElementChild as HTMLButtonElement).click();
  expect(said.pressed).toHaveLength(1);
  expect(await asks(queue)).toBe(true);
  expect(unmounted(before)).toBe(0);
  buttons.destroy();
});

test('a Close and queue button the footer replaced no longer react', async () => {
  const buttons = createFooterButtons();
  const cell = buttons.close(closing());
  const queue = buttons.queue(queueing());
  footerOf(cell, queue);
  buttons.settle(true);
  const before = mark();

  buttons.close(closing());
  buttons.queue(queueing());
  buttons.settle(true);

  expect(unmounted(before)).toBe(2);
  expect(await asks(queue)).toBe(false);
  buttons.destroy();
});

test('a Close and queue button that were not used no longer react', async () => {
  const buttons = createFooterButtons();
  const cell = buttons.close(closing());
  const queue = buttons.queue(queueing());
  footerOf(cell, queue);
  const before = mark();

  buttons.settle(false);

  expect(unmounted(before)).toBe(2);
  expect(await asks(queue)).toBe(false);
});

test('destroy lets go of a Close and queue button, settled or not', async () => {
  const buttons = createFooterButtons();
  const shown = buttons.close(closing());
  const shownQueue = buttons.queue(queueing());
  footerOf(shown, shownQueue);
  buttons.settle(true);
  const built = buttons.close(closing());
  const builtQueue = buttons.queue(queueing());
  footerOf(built, builtQueue);
  const before = mark();

  buttons.destroy();

  expect(unmounted(before)).toBe(4);
  expect(await asks(shownQueue)).toBe(false);
  expect(await asks(builtQueue)).toBe(false);
});

// The Dependabot commands are drawn the same way, one offer to a command: the
// footer lists Rebase and Recreate as two buttons, not a split button.

function rebasing() {
  const pressed: HTMLButtonElement[] = [];
  return {
    kind: 'single' as const,
    main: {
      kind: 'open' as const,
      action: 'rebase' as const,
      id: 'dlg-dependabot-rebase-x',
      label: 'Dependabot: Rebase',
      pressedLabel: 'Rebase requested',
      press: (button: HTMLButtonElement) => void pressed.push(button),
    },
    pressed,
  };
}

function recreating() {
  const done = { confirmed: 0, cancelled: 0 };
  const offer: DependabotOffer = {
    kind: 'confirm',
    id: 'dlg-recreate-confirm-x',
    noteId: 'dlg-recreate-note-x',
    armKey: 'recreate:github:demo#1',
    groupLabel: 'Confirm recreate of #1',
    durationMs: 8000,
    elapsedMs: 0,
    confirm: () => void done.confirmed++,
    cancel: () => void done.cancelled++,
  };
  return { offer, done };
}

test('draws a Dependabot command as the row does, with no split button', () => {
  const buttons = createFooterButtons();

  const button = buttons.dependabot(rebasing());

  expect(button.tagName).toBe('BUTTON');
  expect(button.id).toBe('dlg-dependabot-rebase-x');
  expect(button.className).toBe('row-action');
  expect(button.dataset.botAction).toBe('rebase');
  expect(button.textContent).toBe('Dependabot: Rebase');
  buttons.destroy();
});

test('a Dependabot press hands the board its button, and holds it', async () => {
  const buttons = createFooterButtons();
  const said = rebasing();
  const button = buttons.dependabot(said);
  footerOf(button);

  button.click();
  await tick();
  button.click();
  await tick();

  expect(said.pressed).toEqual([button]);
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(button.textContent).toBe('Rebase requested');
  buttons.destroy();
});

test('a locked Dependabot command prints its reason beside it', () => {
  const buttons = createFooterButtons();

  const cell = buttons.dependabot({
    kind: 'single',
    main: {
      kind: 'locked',
      label: 'Dependabot: Recreate',
      reason: 'The token may not write here.',
      printed: true,
    },
  });

  expect(cell.className).toBe('row-action-locked row-action-locked-visible');
  expect(cell.querySelector('.row-action-note-reason')?.textContent).toBe(
    'The token may not write here.',
  );
  buttons.destroy();
});

test('draws the Recreate confirm step, whose Confirm and Cancel reach the board', () => {
  const buttons = createFooterButtons();
  const step = recreating();
  const cell = buttons.dependabot(step.offer);
  footerOf(cell);

  expect(cell.className).toBe('row-action-group confirm-group');
  const [confirm, cancel] = [...cell.children] as HTMLButtonElement[];
  confirm.click();
  cancel.click();

  expect(step.done).toEqual({ confirmed: 1, cancelled: 1 });
  buttons.destroy();
});

test('a Dependabot build the footer replaced, or did not use, is let go of', async () => {
  const buttons = createFooterButtons();
  const said = rebasing();
  const first = buttons.dependabot(said);
  footerOf(first);
  buttons.settle(true);
  const before = mark();

  buttons.dependabot(rebasing());
  buttons.settle(true);
  expect(unmounted(before)).toBe(1);
  first.click();
  await tick();
  expect(said.pressed).toHaveLength(1);
  expect(first.getAttribute('aria-disabled')).toBeNull();

  buttons.dependabot(rebasing());
  buttons.settle(false);
  expect(unmounted(before)).toBe(2);
  buttons.destroy();
});

test('destroy lets go of a Dependabot build, settled or not', async () => {
  const buttons = createFooterButtons();
  const shown = buttons.dependabot(rebasing());
  footerOf(shown);
  buttons.settle(true);
  const built = buttons.dependabot(rebasing());
  footerOf(built);
  const before = mark();

  buttons.destroy();

  expect(unmounted(before)).toBe(2);
});

// The reason's id stays the same from one build to the next: the footer is
// compared as markup, and a new id would redraw it at every poll (#8472).
test('draws Update branch as the row does, the same from one build to the next', async () => {
  const buttons = createFooterButtons();
  const locked = { kind: 'locked' as const, reason: 'Runs are waiting.' };

  const first = buttons.updateBranch(locked);
  const second = buttons.updateBranch(locked);
  await tick();

  expect(first.querySelector('button')?.textContent).toBe('Update branch');
  expect(first.querySelector('.info-button')).not.toBeNull();
  expect(second.outerHTML).toBe(first.outerHTML);
  buttons.destroy();
});
