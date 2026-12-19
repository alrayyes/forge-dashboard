import { afterEach, expect, test, vi } from 'vitest';
import type { PullRequestItem } from '#lib/data/wire.js';
import { type BoardDialogPage, createBoardDialog } from './board-dialog.js';

// The dialog on a row the board lists (#6993): what it draws when opened and
// as the board's copy changes. The page's own cells are stand-ins.

const item = {
  forge: 'github',
  repo: 'o/r',
  number: 1,
  title: 'T',
} as PullRequestItem;

function button(text: string): HTMLElement {
  const b = document.createElement('button');
  b.id = `cell-${text}`;
  b.textContent = text;
  return b;
}

function page() {
  const host = document.createElement('div');
  const chromes: {
    actions: string[];
    menu: string[][];
    status: string;
  }[] = [];
  const state = {
    listed: true,
    label: 'Merge',
    settled: false,
    header: undefined as HTMLElement | undefined,
  };
  const dialog = {
    open: vi.fn(),
    close: vi.fn(),
    setStatus: vi.fn(),
    setHeaderState: vi.fn(),
    focusClose: vi.fn(),
    actionsElement: () => host,
    optionElement: () => undefined,
    setChrome: (c: {
      actions: HTMLElement[];
      menu?: { label: string }[][];
      status: HTMLElement | null;
    }) => {
      host.replaceChildren(...c.actions);
      chromes.push({
        actions: c.actions.map((a) => String(a.textContent)),
        menu: (c.menu ?? []).map((g) => g.map((m) => m.label)),
        status: c.status?.textContent ?? '',
      });
    },
  };
  document.body.replaceChildren(host);
  const deps = {
    dialog: () => dialog,
    find: () => [item].find(() => state.listed),
    scoped: <T>(build: () => T) => build(),
    detailsStatus: () => ({ state: state.header }),
    drawClosedChips: () => {},
    opened: () => {},
    offersAutoMerge: () => false,
    chrome: {
      status: () => null,
      option: () => null,
      autoMerge: () => undefined,
      inlineLines: () => null,
      ownFailureLines: () => [],
    },
    footer: {
      isSettled: () => state.settled,
      settledBadge: () => button('Merged'),
      named: () => [['merge', button(state.label)]],
      primary: () => 'merge',
      extras: () => [button('Hide')],
      menu: () => [] as HTMLElement[][],
      close: () => button('Close'),
      dedupeRetryButtons: () => {},
    },
    buttons: { settle: () => {} },
    reopen: {},
  } as unknown as BoardDialogPage;
  return {
    boardDialog: createBoardDialog(deps),
    dialog,
    chromes,
    state,
    host,
    footer: deps.footer,
  };
}

afterEach(() => document.body.replaceChildren());

test('opening draws the footer for the pull request it was opened on', () => {
  const { boardDialog, dialog, chromes } = page();

  boardDialog.open(item, 'trigger');

  expect(boardDialog.key()).not.toBeNull();
  expect(dialog.open).toHaveBeenCalledTimes(1);
  expect(chromes[0]?.actions).toEqual([
    'Merge',
    'Hide',
    'Close without mergingClose',
  ]);
});

test('Renovate: Rebase lands in the menu, not the footer', () => {
  const { boardDialog, chromes, footer } = page();
  footer.menu = () => [[button('Renovate: Rebase')], [button('Hide')]];

  boardDialog.open(item, 'trigger');

  expect(chromes[0]?.menu).toEqual([['Renovate: Rebase'], ['Hide']]);
  expect(chromes[0]?.actions).not.toContain('Renovate: Rebase');
});

test('a menu item that changes redraws the dialog, though the footer did not', () => {
  const { boardDialog, chromes, footer } = page();
  let label = 'Renovate: Rebase';
  footer.menu = () => [[button(label)]];
  boardDialog.open(item, 'trigger');

  label = 'Rebase requested';
  boardDialog.refresh();

  expect(chromes).toHaveLength(2);
  expect(chromes[1]?.menu).toEqual([['Rebase requested']]);
});

test('a change in the header status redraws it, so Update branch follows its request (#7280)', () => {
  const { boardDialog, dialog, state } = page();
  const group = (words: string) => {
    const g = document.createElement('div');
    g.textContent = words;
    return g;
  };
  state.header = group('Behind  Update');
  boardDialog.open(item, 'trigger');
  dialog.setStatus.mockClear();

  boardDialog.refresh();
  expect(dialog.setStatus).not.toHaveBeenCalled();

  state.header = group('Queued');
  boardDialog.refresh();
  expect(dialog.setStatus).toHaveBeenCalledTimes(1);
  expect(dialog.setStatus.mock.calls[0]?.[0].state.textContent).toBe('Queued');
});

test('Close has a named section of its own, after the other actions', () => {
  const { boardDialog, host } = page();

  boardDialog.open(item, 'trigger');

  const section = host.lastElementChild as HTMLElement;
  expect(section.tagName).toBe('SECTION');
  const heading = document.getElementById(
    String(section.getAttribute('aria-labelledby')),
  );
  expect(heading?.tagName).toBe('H3');
  expect(heading?.textContent).toBe('Close without merging');
  expect(section.querySelectorAll('button')).toHaveLength(1);
  expect(section.querySelector('button')?.textContent).toBe('Close');
});

test('a row with no Close has no section for one', () => {
  const { boardDialog, host, footer } = page();
  footer.close = () => null;

  boardDialog.open(item, 'trigger');

  expect(host.querySelector('section')).toBeNull();
});

test('a Close the retry dedupe drops leaves no empty section', () => {
  const { boardDialog, host, footer } = page();
  footer.dedupeRetryButtons = (holder) => holder.lastElementChild?.remove();

  boardDialog.open(item, 'trigger');

  expect(host.querySelector('section')).toBeNull();
});

test('an unchanged board redraws nothing, a changed button keeps focus', () => {
  const { boardDialog, chromes, state, host } = page();
  boardDialog.open(item, 'trigger');

  boardDialog.refresh();
  expect(chromes).toHaveLength(1);

  host.querySelector('button')?.focus();
  state.label = 'Merging';
  boardDialog.refresh();
  expect(chromes).toHaveLength(2);
  expect(document.activeElement?.textContent).toBe('Merging');
});

test('a pull request that left the board says so, with nothing to press', () => {
  const { boardDialog, chromes, state } = page();
  boardDialog.open(item, 'trigger');

  state.listed = false;
  boardDialog.setGone(true);
  boardDialog.refresh();

  expect(chromes.at(-1)?.status).toContain('no longer on the board');
  expect(chromes.at(-1)?.actions).toEqual([]);
});

test('closing reports the pull request once, and draws nothing after', () => {
  const { boardDialog, chromes } = page();
  boardDialog.open(item, 'trigger');

  expect(boardDialog.closed()).toContain('o/r');
  expect(boardDialog.closed()).toBeNull();
  boardDialog.refresh();
  expect(chromes).toHaveLength(1);
});
