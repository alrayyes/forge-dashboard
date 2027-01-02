import { afterEach, expect, test, vi } from 'vitest';
import { forgeLabelOf } from '#lib/data/forges.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import type { StateMenu } from '#lib/issue-dialog-actions.js';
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
    stateMenu: { label: string; items: string[]; alongside: boolean } | null;
    option: HTMLElement | null;
  }[] = [];
  const menus: (StateMenu | null)[] = [];
  const state = {
    listed: true,
    label: 'Merge',
    settled: false,
    header: undefined as HTMLElement | undefined,
    conflict: null as { base: string; files: string[] } | null,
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
      stateMenu?: StateMenu | null;
    }) => {
      drawn.push(c);
      host.replaceChildren(...c.actions);
      menus.push(c.stateMenu ?? null);
      chromes.push({
        stateMenu: c.stateMenu
          ? {
              label: c.stateMenu.label,
              items: c.stateMenu.items.map((i) => i.label),
              alongside: c.stateMenu.alongside === true,
            }
          : null,
        option: c.option ?? null,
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
      stoppedReasonId: () => undefined,
      inlineLines: () => null,
      ownFailureLines: () => [],
      conflict: () => state.conflict,
    },
    footer: {
      isSettled: () => state.settled,
      settledBadge: () => button('Merged'),
      named: () => [['merge', button(state.label)]],
      primary: () => 'merge',
      extras: () => [button('Hide')],
      menu: () => [] as HTMLElement[][],
      close: () => button('Close'),
      updateBranch: (): HTMLElement | null => null,
      dedupeRetryButtons: () => {},
    },
    buttons: { settle: () => {} },
    reopen: {
      feedback: { start: vi.fn(), update: vi.fn(), drop: vi.fn() },
      failAction: vi.fn(),
      ref: () => ({}),
      context: () => ({}),
      rateLimitedReason: () => 'limited',
      restore: vi.fn(),
      refresh: () => Promise.resolve(),
    },
  } as unknown as BoardDialogPage;
  return {
    boardDialog: createBoardDialog(deps),
    dialog,
    drawn,
    chrome: deps.chrome,
    chromes,
    menus,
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
  expect(chromes[0]?.actions).toEqual(['Merge']);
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

  expect(chromes[0]?.actions).toEqual(['Merge', 'Rebase', 'Recreate']);
});

// Update branch has its own place, straight after the first action (#8472).
test.each([
  ['after Merge', ['merge'], 'merge', ['Merge', 'Update branch']],
  [
    'between Rebase and Recreate',
    ['dependabot_rebase', 'dependabot_recreate'],
    'dependabot_rebase',
    ['Rebase', 'Update branch', 'Recreate'],
  ],
  [
    'before Recreate where Dependabot cannot rebase',
    ['dependabot_recreate'],
    undefined,
    ['Update branch', 'Recreate'],
  ],
  ['alone where nothing else is offered', [], undefined, ['Update branch']],
  [
    'before a rerun where updating is the main action',
    ['rerun_checks'],
    'update_branch',
    ['Update branch', 'Rerun'],
  ],
] as const)('Update branch goes %s', (_, offered, primary, order) => {
  const { boardDialog, chromes, footer, host } = page();
  const words = {
    merge: 'Merge',
    dependabot_rebase: 'Rebase',
    dependabot_recreate: 'Recreate',
    rerun_checks: 'Rerun',
  };
  footer.named = () =>
    offered.map((name) => [name, button(words[name])]) as never;
  footer.primary = () => primary as never;
  footer.extras = () => [];
  footer.updateBranch = () => button('Update branch');

  boardDialog.open(item, 'trigger');

  expect(chromes[0]?.actions).toEqual(order);
  // It is never the filled one.
  expect(
    [...host.querySelectorAll('.details-action-primary')].map(
      (cell) => cell.textContent,
    ),
  ).not.toContain('Update branch');
});

test('a confirmed conflict offers no Update branch', () => {
  const { boardDialog, chromes, footer, state } = page();
  state.conflict = { base: 'main', files: ['a.ts'] };
  footer.named = () => [['merge', null]] as never;
  footer.extras = () => [];
  footer.updateBranch = () => button('Update branch');

  boardDialog.open(item, 'trigger');

  expect(chromes[0]?.actions).toEqual([]);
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

  expect(chromes[0]?.actions).toEqual(['Queue merge for 14:00']);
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

// A confirmed conflict (#7283): the footer holds nothing, and a red note at the
// top of the body gives the reason and the files. The header's "Open on <forge>" button
// is the way to the forge.
test('a confirmed conflict leaves no footer button, even a locked Merge', () => {
  const { boardDialog, chromes, footer, state } = page();
  state.conflict = { base: 'main', files: ['a.ts'] };
  footer.named = () =>
    [['merge', locked('Merge', 'The branch has a conflict.')]] as never;

  boardDialog.open(item, 'trigger');

  expect(chromes[0]?.actions).toEqual([]);
  expect(chromes[0]?.status).not.toContain('Merge is locked');
});

test('a confirmed conflict is a red note naming the base, the forge and the files', () => {
  const { boardDialog, drawn, state } = page();
  state.conflict = { base: 'main', files: ['web/src/lib/Row.svelte', 'b.go'] };

  boardDialog.open(item, 'trigger');

  const status = drawn[0]?.status as HTMLElement;
  const note = status.matches('.details-conflict')
    ? status
    : status.querySelector('.details-conflict');
  expect(note?.textContent).toContain('Conflict with main');
  expect(note?.textContent).toContain(
    `Resolve it on ${forgeLabelOf(item.forge)}: tap Open on ${forgeLabelOf(item.forge)} above.`,
  );
  const files = [...(note?.querySelectorAll('code') ?? [])].map(
    (code) => code.textContent,
  );
  expect(files).toEqual(['web/src/lib/Row.svelte', 'b.go']);
});

test('a conflict naming no file still says it, without a files line', () => {
  const { boardDialog, drawn, state } = page();
  state.conflict = { base: 'main', files: [] };

  boardDialog.open(item, 'trigger');

  const text = drawn[0]?.status?.textContent ?? '';
  expect(text).toContain('Conflict with main');
  expect(text).not.toContain('Files');
});

test('a conflict keeps the ⋯ menu, with what the footer would have held', () => {
  const { boardDialog, chromes, state } = page();
  state.conflict = { base: 'main', files: [] };

  boardDialog.open(item, 'trigger');

  expect(chromes[0]?.menu.flat()).toContain('Hide');
});

function dependabotCells(): [string, HTMLElement][] {
  return [
    ['dependabot_rebase', button('Rebase')],
    ['dependabot_recreate', button('Recreate')],
  ];
}

test('a conflict keeps the Dependabot pair in the footer, without the locked Merge', () => {
  const { boardDialog, chromes, footer, state } = page();
  state.conflict = { base: 'main', files: [] };
  footer.named = () =>
    [
      ['merge', locked('Merge', 'The branch has a conflict.')],
      ...dependabotCells(),
    ] as never;
  footer.extras = () => [];

  boardDialog.open(item, 'trigger');

  expect(chromes[0]?.actions).toEqual(['Rebase', 'Recreate']);
  expect(chromes[0]?.menu.flat()).not.toContain('Merge');
});

test('a conflict drops a locked Merge that is described by words elsewhere', () => {
  const { boardDialog, chromes, footer, state } = page();
  state.conflict = { base: 'main', files: [] };
  const wrap = locked('Merge', 'x');
  wrap.querySelector('.row-action-note')?.remove();
  footer.named = () => [['merge', wrap]] as never;
  footer.extras = () => [];

  boardDialog.open(item, 'trigger');

  expect(chromes[0]?.actions).toEqual([]);
});

test('a conflict keeps Rebase and Recreate when one of them is the primary action', () => {
  const { boardDialog, chromes, footer, state } = page();
  state.conflict = { base: 'main', files: [] };
  footer.named = () => dependabotCells() as never;
  footer.primary = () => 'dependabot_recreate' as never;
  footer.extras = () => [];

  boardDialog.open(item, 'trigger');

  expect(chromes[0]?.actions).toEqual(['Rebase', 'Recreate']);
});

test('a conflict moves another action the footer would have held to the ⋯ menu', () => {
  const { boardDialog, chromes, footer, state } = page();
  state.conflict = { base: 'main', files: [] };
  footer.named = () =>
    [['rerun_checks', button('Rerun failed checks')]] as never;
  footer.extras = () => [];

  boardDialog.open(item, 'trigger');

  expect(chromes[0]?.actions).toEqual([]);
  expect(chromes[0]?.menu.flat()).toContain('Rerun failed checks');
});

test('a Merge already running stays in the footer when a conflict is confirmed', () => {
  const { boardDialog, chromes, footer, state } = page();
  state.conflict = { base: 'main', files: [] };
  footer.named = () => [['merge', button('Merging')]] as never;
  footer.extras = () => [];

  boardDialog.open(item, 'trigger');

  expect(chromes[0]?.actions).toEqual(['Merging']);
});

test('a locked Close keeps its reason under the red note', () => {
  const { boardDialog, drawn, footer, state } = page();
  state.conflict = { base: 'main', files: [] };
  const close = locked('Close pull request', 'The forge is unreachable.');
  footer.close = () => close as never;

  boardDialog.open(item, 'trigger');

  const status = drawn[0]?.status as HTMLElement;
  expect(status.firstElementChild?.matches('.details-conflict')).toBe(true);
  expect(status.textContent).toContain('Close pull request is locked');
  expect(status.textContent).toContain('The forge is unreachable.');
});

test('the status the page built stays under the red note', () => {
  const { boardDialog, drawn, state, chrome } = page();
  state.conflict = { base: 'main', files: [] };
  const built = document.createElement('p');
  built.textContent = 'Stacked on #3';
  chrome.status = () => built;

  boardDialog.open(item, 'trigger');

  const status = drawn[0]?.status as HTMLElement;
  expect(status.firstElementChild?.matches('.details-conflict')).toBe(true);
  expect(status.textContent).toContain('Stacked on #3');
});

test('the red note is marked as the conflict says to', () => {
  const { boardDialog, drawn, state } = page();
  state.conflict = {
    base: 'main',
    files: [],
    mark: (note: HTMLElement) => {
      note.dataset.claim = 'carried_over';
      return note;
    },
  } as never;

  boardDialog.open(item, 'trigger');

  const status = drawn[0]?.status as HTMLElement;
  expect(status.matches('.details-conflict[data-claim]')).toBe(true);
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

// Close and Reopen live in the state pill's menu (#7278): no confirm step, an
// Undo that stays until dismissed.
function openClose(pressed: () => void): HTMLElement {
  const wrap = document.createElement('span');
  wrap.className = 'row-action-group close-group';
  const b = document.createElement('button');
  b.className = 'row-action close';
  b.textContent = 'Close pull request';
  b.addEventListener('click', pressed);
  wrap.append(b);
  return wrap;
}

test('an open pull request that may be closed gets a menu on its pill, not a footer button', () => {
  const { boardDialog, chromes, footer } = page();
  footer.close = () => openClose(() => {});

  boardDialog.open(item, 'trigger');

  expect(chromes[0]?.stateMenu).toEqual({
    label: 'Open',
    items: ['Close pull request', 'Close with a comment'],
    alongside: true,
  });
  expect(chromes[0]?.actions).not.toContain('Close pull request');
});

test('a locked Close is a note at the top with its reason, and the pill opens nothing', () => {
  const { boardDialog, chromes, footer } = page();
  footer.close = () => locked('Close pull request', 'Read only.');

  boardDialog.open(item, 'trigger');

  expect(chromes[0]?.stateMenu).toBeNull();
  expect(chromes[0]?.actions).not.toContain('Close pull request');
  expect(chromes[0]?.status).toContain('Close pull request is locked');
  expect(chromes[0]?.status).toContain('Read only.');
});

test('choosing Close presses it at once, with no confirm step', () => {
  const { boardDialog, menus, footer } = page();
  const pressed = vi.fn();
  footer.close = () => openClose(pressed);
  boardDialog.open(item, 'trigger');

  menus[0]?.items[0]?.run();

  expect(pressed).toHaveBeenCalledTimes(1);
});

test('after a close the pill says Closed and offers Reopen, and a snackbar offers Undo', () => {
  const { boardDialog, chromes, host } = page();
  boardDialog.open(item, 'trigger');

  boardDialog.showClosed(item);

  const last = chromes.at(-1);
  expect(last?.stateMenu).toEqual({
    label: 'Closed',
    items: ['Reopen pull request'],
    alongside: false,
  });
  expect(host.textContent).toContain('Closed #1');
  expect(host.querySelector('button')?.textContent).toBe('Undo');
  expect(document.activeElement?.textContent).toBe('Undo');
});

test('the snackbar stays until its × is pressed', () => {
  const { boardDialog, host } = page();
  boardDialog.open(item, 'trigger');
  boardDialog.showClosed(item);

  boardDialog.refresh();
  expect(host.textContent).toContain('Closed #1');

  host
    .querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')
    ?.click();
  expect(host.textContent).not.toContain('Closed #1');
});

test("a reopen the forge refuses is said in the snackbar: Couldn't reopen #1: its branch is gone.", async () => {
  const { boardDialog, host } = page();
  boardDialog.open(item, 'trigger');
  boardDialog.showClosed(item);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json(
        { code: 'unknown', message: 'its branch is gone.' },
        { status: 409 },
      ),
    ),
  );

  host.querySelector<HTMLButtonElement>('button')?.click();
  await vi.waitFor(() =>
    expect(host.textContent).toContain(
      "Couldn't reopen #1: its branch is gone.",
    ),
  );
  vi.unstubAllGlobals();
});

test('Close with a comment posts the comment, then presses Close', async () => {
  const { boardDialog, menus, chromes, host, footer } = page();
  const pressed = vi.fn();
  footer.close = () => openClose(pressed);
  const fetched = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetched);
  boardDialog.open(item, 'trigger');

  menus[0]?.items[1]?.run();
  const field = chromes.at(-1)?.option?.querySelector('textarea');
  expect(field).toBeTruthy();
  (field as HTMLTextAreaElement).value = 'Superseded by #2';
  field?.dispatchEvent(new Event('input'));
  host.querySelector<HTMLButtonElement>('button')?.click();

  await vi.waitFor(() => expect(pressed).toHaveBeenCalledTimes(1));
  const [url, init] = fetched.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('/api/v1/issues/comment');
  expect(JSON.parse(String(init.body)).body).toBe('Superseded by #2');
  vi.unstubAllGlobals();
});

test('a blank comment is not sent', async () => {
  const { boardDialog, menus, host, footer } = page();
  const pressed = vi.fn();
  footer.close = () => openClose(pressed);
  boardDialog.open(item, 'trigger');
  menus[0]?.items[1]?.run();

  host.querySelector<HTMLButtonElement>('button')?.click();

  expect(pressed).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('Write a comment first');
});

// Comment-and-close, from the open field to what is said afterwards (#7278).
async function compose() {
  const p = page();
  p.footer.close = () => openClose(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 204 })),
  );
  p.boardDialog.open(item, 'trigger');
  p.menus[0]?.items[1]?.run();
  const field = p.chromes.at(-1)?.option?.querySelector('textarea');
  (field as HTMLTextAreaElement).value = 'Superseded by #2';
  field?.dispatchEvent(new Event('input'));
  return p;
}

const said = (p: ReturnType<typeof page>) =>
  (p.drawn.at(-1) as { feedback?: HTMLElement | null }).feedback?.textContent ??
  '';

test('Escape in the comment field ends it and says it took the key', async () => {
  const p = await compose();
  expect(p.chromes.at(-1)?.option).toBeTruthy();

  expect(p.boardDialog.escape()).toBe(true);

  expect(p.chromes.at(-1)?.option).toBeNull();
  expect(p.boardDialog.escape()).toBe(false);
  vi.unstubAllGlobals();
});

test('Escape while the comment is posting is taken and does nothing', async () => {
  const p = await compose();
  let release: (r: Response) => void = () => {};
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>((r) => (release = r))),
  );
  p.host.querySelector<HTMLButtonElement>('button')?.click();

  expect(p.boardDialog.escape()).toBe(true);
  expect(p.chromes.at(-1)?.option).toBeTruthy();

  release(new Response(null, { status: 204 }));
  vi.unstubAllGlobals();
});

test('Escape and Cancel put focus back on the state pill', async () => {
  const p = await compose();
  const pill = document.createElement('button');
  pill.id = 'details-state-pill';
  document.body.append(pill);

  p.boardDialog.escape();
  await vi.waitFor(() => expect(document.activeElement).toBe(pill));

  pill.blur();
  p.menus.at(-1)?.items[1]?.run();
  p.host.querySelectorAll('button')[1]?.click();
  await vi.waitFor(() => expect(document.activeElement).toBe(pill));
  vi.unstubAllGlobals();
});

test('a Close that is locked after the comment says the comment went out, and why', async () => {
  const locked = document.createElement('span');
  locked.className = 'row-action-locked';
  const why = document.createElement('span');
  why.className = 'row-action-note-reason';
  why.textContent = 'read only';
  locked.append(why);
  const p = await compose();
  p.footer.close = () => locked;

  p.host.querySelector<HTMLButtonElement>('button')?.click();

  await vi.waitFor(() =>
    expect(said(p)).toContain(
      "Comment posted, but the pull request couldn't be closed: read only",
    ),
  );
  vi.unstubAllGlobals();
});

test('a Close with no button and no reason still says the comment went out', async () => {
  const p = await compose();
  p.footer.close = () => null as never;

  p.host.querySelector<HTMLButtonElement>('button')?.click();

  await vi.waitFor(() =>
    expect(said(p)).toContain(
      "Comment posted, but the pull request couldn't be closed: it can't be closed right now",
    ),
  );
  vi.unstubAllGlobals();
});

test('a Close the forge then refuses is told after Comment posted', async () => {
  const p = await compose();
  p.host.querySelector<HTMLButtonElement>('button')?.click();
  await vi.waitFor(() => expect(p.chromes.at(-1)?.option).toBeNull());

  const failure = document.createElement('div');
  failure.textContent = "Couldn't close #1: no permission";
  p.chrome.inlineLines = () => failure;
  p.boardDialog.redraw();
  p.boardDialog.refresh();

  expect(said(p)).toContain('Comment posted, but the pull request');
  expect(said(p)).toContain("Couldn't close #1: no permission");
  vi.unstubAllGlobals();
});

test('pressing another footer action drops the "Comment posted" note', async () => {
  const p = await compose();
  p.host.querySelector<HTMLButtonElement>('button')?.click();
  await vi.waitFor(() => expect(p.chromes.at(-1)?.option).toBeNull());
  p.chrome.inlineLines = () => {
    const failure = document.createElement('div');
    failure.textContent = "Couldn't close #1: no permission";
    return failure;
  };
  p.boardDialog.redraw();
  p.boardDialog.refresh();
  expect(said(p)).toContain('Comment posted');

  p.host.querySelector<HTMLButtonElement>('#cell-Merge')?.click();
  p.boardDialog.redraw();
  p.boardDialog.refresh();

  expect(said(p)).not.toContain('Comment posted');
  expect(said(p)).toContain("Couldn't close #1: no permission");
  vi.unstubAllGlobals();
});
