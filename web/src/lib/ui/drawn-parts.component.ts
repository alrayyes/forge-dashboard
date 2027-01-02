import { tick } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { createHeaderParts } from './drawn-parts.js';

// The details header is built by hand and adopted into the dialog a flush
// later. Building one must not blank the one on screen.
const parts = createHeaderParts();

afterEach(() => {
  parts.destroy();
  // The milestone dialog is mounted once for the page and kept by its module.
  for (const node of document.body.querySelectorAll(
    ':scope > :not(#milestone-dialog)',
  ))
    node.remove();
});

const merge = {
  status: 'conflicting',
  ci: 'success',
  conflict: {},
  earlier: '',
};

function build(label: string) {
  const node = document.createElement('div');
  parts.drawMerge(node, merge);
  parts.drawChips(node, [{ name: 'draft', label }]);
  return node;
}

const milestoneDialog = () =>
  document.querySelector<HTMLDialogElement>('#milestone-dialog');

const shown = (node: HTMLElement) => node.textContent?.trim() ?? '';

// A loaded runner can take well over the default poll second to load the dialog.
const SLOW = { timeout: 10_000 };

test('a header that is only built leaves the one on screen drawn', async () => {
  const first = build('first');
  document.body.append(first);
  await tick();

  const unused = build('unused');
  expect(shown(first)).toBe('Conflictfirst');
  await tick();

  expect(shown(first)).toBe('Conflictfirst');
  // Never adopted, so let go of.
  expect(shown(unused)).toBe('');
});

test('a header that takes the place of another releases the old one', async () => {
  const first = build('first');
  document.body.append(first);
  await tick();

  const next = build('next');
  first.replaceWith(next);
  await tick();

  expect(shown(first)).toBe('');
  expect(shown(next)).toBe('Conflictnext');
});

// A label chip carries the forge's colour as a dot; the attribute chips beside it (Draft,
// Bot, Auto-merge) are quiet outlines and never get a colour style.
test('only a label chip carries a colour style', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  parts.drawChips(host, [
    { name: 'draft', label: 'Draft' },
    { name: 'bot', label: 'Bot' },
    {
      name: 'label',
      label: 'bug',
      style: '--label-dot: #d73a4a',
    },
  ]);
  await tick();

  const styled = [...host.querySelectorAll('.attr-chip')].map((chip) => ({
    name: chip.className,
    style: chip.getAttribute('style'),
  }));
  expect(styled).toEqual([
    { name: 'attr-chip draft', style: null },
    { name: 'attr-chip bot', style: null },
    { name: 'attr-chip label', style: '--label-dot: #d73a4a;' },
  ]);
});

// An issue's pop-up shows its milestone beside its labels (#6972), as the same
// chip the row draws, and a click opens the milestone's dialog.
test('a milestone chip is drawn in the header and opens its dialog', async () => {
  const opened: string[] = [];
  const host = document.createElement('div');
  document.body.append(host);
  parts.drawMilestone(host, {
    title: 'Main branches page',
    id: 'milestone-chip-pop-up',
    targets: [{ forge: 'alpha', repo: 'o/r', number: 4 }],
    onOpenIssue: () => opened.push('issue'),
    onOpenLinked: () => opened.push('linked'),
  });
  await tick();

  const chip = host.querySelector<HTMLButtonElement>('button.milestone-chip');
  expect(chip?.getAttribute('aria-label')).toBe(
    'Milestone: Main branches page',
  );
  expect(chip?.id).toBe('milestone-chip-pop-up');

  chip?.click();
  // The first open loads the dialog, so it is not there on the next tick.
  await expect.poll(() => milestoneDialog()?.open, SLOW).toBe(true);
  const dialog = milestoneDialog();
  expect(dialog?.querySelector('#ms-title')?.textContent?.trim()).toBe(
    'Main branches page',
  );
  dialog?.close();
});

// A chip in a dialog is in the one it opens over, so it closes that one first
// (#6973): the page does, and says where focus goes once the new one closes.
test('a milestone chip with a way out of its dialog leaves it, then opens the milestone back to the first opener', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  parts.drawMilestone(host, {
    title: 'Main branches page',
    id: 'chip-in-dialog',
    targets: [{ forge: 'alpha', repo: 'o/r', number: 4 }],
    onOpenIssue: () => {},
    onOpenLinked: () => {},
    leave: (then) => then('row-title'),
  });
  await tick();

  host.querySelector<HTMLButtonElement>('button.milestone-chip')?.click();

  await expect.poll(() => milestoneDialog()?.open, SLOW).toBe(true);
  const dialog = milestoneDialog();
  const back = document.createElement('button');
  back.id = 'row-title';
  document.body.append(back);
  dialog?.close();
  await expect.poll(() => document.activeElement).toBe(back);
});
