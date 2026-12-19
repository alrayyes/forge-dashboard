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
  const drawn: Parameters<typeof dialog.setChrome>[0][] = [];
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
      option?: HTMLElement | null;
      autoUpdate?: HTMLElement | null;
      autoMerge?: Record<string, unknown> | null;
    }) => {
      drawn.push(c);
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
      armedWords: () => null,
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
    drawn,
    chrome: deps.chrome,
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
  // One action in the footer (#7283): the extra goes to the ⋯ menu.
  expect(chromes[0]?.actions).toEqual(['Merge', 'Close without mergingClose']);
  expect(chromes[0]?.menu).toEqual([['Hide']]);
});

// The footer holds one action (#7283): Merge while the row has one, else the
// server's primary one, else the rerun, else what a rate limit offers. The rest sit in the
// ⋯ menu, in a group of their own before the bot and Hide groups.
test('without Merge, the primary action alone is in the footer, the other named ones in the menu', () => {
  const { boardDialog, chromes, footer } = page();
  footer.named = () =>
    [
      ['merge', null],
      ['dependabot_rebase', button('Rebase')],
      ['dependabot_recreate', button('Recreate')],
      ['rerun_checks', button('Rerun failed checks')],
    ] as never;
  footer.primary = () => 'rerun_checks' as never;
  footer.extras = () => [];
  footer.menu = () => [[button('Hide')]];

  boardDialog.open(item, 'trigger');

  expect(chromes[0]?.actions).toEqual([
    'Rerun failed checks',
    'Rebase',
    'Recreate',
    'Close without mergingClose',
  ]);
  expect(chromes[0]?.menu).toEqual([['Hide']]);
});

test('Dependabot Rebase and Recreate stay together beside the one action', () => {
  const { boardDialog, chromes, footer } = page();
  footer.named = () =>
    [
      ['merge', button('Merge')],
      ['dependabot_rebase', button('Rebase')],
      ['dependabot_recreate', button('Recreate')],
    ] as never;
  footer.primary = () => 'merge' as never;
  footer.extras = () => [];

  boardDialog.open(item, 'trigger');

  expect(chromes[0]?.actions).toEqual([
    'Merge',
    'Rebase',
    'Recreate',
    'Close without mergingClose',
  ]);
});

test('Merge is the footer action while the row has one, whatever is primary', () => {
  const { boardDialog, chromes, footer } = page();
  footer.named = () =>
    [
      ['rerun_checks', button('Rerun failed checks')],
      ['merge', button('Merge')],
    ] as never;
  footer.primary = () => 'rerun_checks' as never;
  footer.extras = () => [];

  boardDialog.open(item, 'trigger');

  expect(chromes[0]?.actions[0]).toBe('Merge');
  expect(chromes[0]?.menu).toEqual([['Rerun failed checks']]);
});

test('with no named action, the first extra is the footer action', () => {
  const { boardDialog, chromes, footer } = page();
  footer.named = () => [['merge', null]] as never;
  footer.primary = () => undefined;
  footer.extras = () => [button('Queue merge for 14:00'), button('Cancel')];

  boardDialog.open(item, 'trigger');

  expect(chromes[0]?.actions).toEqual([
    'Queue merge for 14:00',
    'Close without mergingClose',
  ]);
  expect(chromes[0]?.menu).toEqual([['Cancel']]);
});

test('nothing that applies leaves no footer action at all', () => {
  const { boardDialog, chromes, footer } = page();
  footer.named = () => [['merge', null]] as never;
  footer.extras = () => [];
  footer.close = () => null;

  boardDialog.open(item, 'trigger');

  expect(chromes[0]?.actions).toEqual([]);
});

// A locked action is a wrapper: the button, and the reason printed beside it.
function locked(label: string, reason: string, next?: string): HTMLElement {
  const wrap = document.createElement('span');
  wrap.className = 'row-action-locked row-action-locked-visible';
  const b = button(label);
  b.setAttribute('aria-disabled', 'true');
  b.setAttribute('aria-describedby', 'why-1');
  const note = document.createElement('span');
  note.className = 'row-action-note';
  note.id = 'why-1';
  const words = document.createElement('span');
  words.className = 'row-action-note-reason';
  words.textContent = reason;
  note.append(words);
  if (next) {
    const more = document.createElement('span');
    more.className = 'row-action-note-next';
    more.textContent = next;
    note.append(more);
  }
  wrap.append(b, note);
  return wrap;
}

test('a locked Merge stays the footer button, and its reason is a note at the top', () => {
  const { boardDialog, chromes, footer, host } = page();
  footer.named = () =>
    [
      [
        'merge',
        locked('Merge', 'Checks are still running.', 'It unlocks by itself.'),
      ],
    ] as never;
  footer.extras = () => [];
  footer.menu = () => [];

  boardDialog.open(item, 'trigger');

  const button = host.querySelector('button');
  expect(button?.getAttribute('aria-disabled')).toBe('true');
  expect(host.querySelector('.row-action-note')).toBeNull();
  const status = chromes[0]?.status ?? '';
  expect(status).toContain('Merge is locked');
  expect(status).toContain('Checks are still running.');
  expect(status).toContain('It unlocks by itself.');
});

test('the note keeps the id the locked button is described by', () => {
  const { boardDialog, drawn, footer } = page();
  footer.named = () =>
    [['merge', locked('Merge', 'Checks are still running.')]] as never;
  footer.extras = () => [];
  boardDialog.open(item, 'trigger');

  const status = drawn[0]?.status as HTMLElement;
  document.body.append(status);
  expect(document.getElementById('why-1')?.textContent).toContain(
    'Checks are still running.',
  );
});

test('a note joins the status the page built, below it', () => {
  const { boardDialog, drawn, footer, chrome } = page();
  const built = document.createElement('p');
  built.textContent = 'Behind main';
  chrome.status = () => built;
  footer.named = () =>
    [['merge', locked('Merge', 'Checks are still running.')]] as never;
  footer.extras = () => [];

  boardDialog.open(item, 'trigger');

  const text = drawn[0]?.status?.textContent ?? '';
  expect(text.indexOf('Behind main')).toBeLessThan(
    text.indexOf('Merge is locked'),
  );
});

test('Renovate: Rebase lands in the menu, not the footer', () => {
  const { boardDialog, chromes, footer } = page();
  footer.extras = () => [];
  footer.menu = () => [[button('Renovate: Rebase')], [button('Hide')]];

  boardDialog.open(item, 'trigger');

  expect(chromes[0]?.menu).toEqual([['Renovate: Rebase'], ['Hide']]);
  expect(chromes[0]?.actions).not.toContain('Renovate: Rebase');
});

test('a menu item that changes redraws the dialog, though the footer did not', () => {
  const { boardDialog, chromes, footer } = page();
  let label = 'Renovate: Rebase';
  footer.extras = () => [];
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

// The Automation card (#7281): the auto-update switch is its own row, not the
// footer's option, and the armed wait is the Auto-merge row's words.
const offer = (over: Record<string, unknown> = {}) =>
  ({ on: true, busy: false, press: () => {}, ...over }) as never;

test('the auto-update switch goes to the card, and the footer has no option', () => {
  const { boardDialog, drawn, chrome } = page();
  const update = document.createElement('div');
  chrome.option = () => update;

  boardDialog.open(item, 'trigger');

  expect(drawn[0]?.autoUpdate).toBe(update);
  expect(drawn[0]?.option ?? null).toBeNull();
});

test('the armed wait rides on the auto-merge offer as its words', () => {
  const { boardDialog, drawn, chrome } = page();
  chrome.autoMerge = () => offer({ note: 'Scheduled on Forgejo' });
  chrome.armedWords = () => ['Waiting for CI', 'Auto-merge is waiting.'];

  boardDialog.open(item, 'trigger');

  expect(drawn[0]?.autoMerge).toMatchObject({
    note: 'Scheduled on Forgejo',
    words: ['Waiting for CI', 'Auto-merge is waiting.'],
  });
});

test('a change in the armed words redraws the card', () => {
  const { boardDialog, chromes, chrome } = page();
  let words = ['Waiting for CI'];
  chrome.autoMerge = () => offer();
  chrome.armedWords = () => words;
  boardDialog.open(item, 'trigger');

  words = ['Auto-merge stopped'];
  boardDialog.refresh();

  expect(chromes).toHaveLength(2);
});

test('a pull request closed in the dialog shows Auto-merge off, and why', () => {
  const { boardDialog, drawn } = page();
  boardDialog.open(item, 'trigger');

  boardDialog.showClosed(item);

  const closed = drawn.at(-1)?.autoMerge as Record<string, unknown>;
  expect(closed).toMatchObject({ on: false, busy: false });
  expect(closed.unavailable).toBe('This pull request is closed.');
  expect(closed.words).toEqual(['Off: this pull request is closed.']);
  expect(drawn.at(-1)?.autoUpdate ?? null).toBeNull();
});
