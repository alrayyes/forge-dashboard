import { type ComponentProps, mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { ciPillModel } from '#lib/ui/ci-pill-model.js';
import { buttonEl, markPending } from '#lib/ui/dom.js';
import { teachShippedForges } from '../../data/forges-fixture';
import StatusCell from './StatusCell.svelte';

beforeEach(teachShippedForges);

// The board still builds the row's actions and wait chip by hand, and they are
// put into the status cell's slots.

type Draw = ComponentProps<typeof StatusCell>;

const item = {
  forge: 'github',
  url: 'https://example.com/demo-owner/demo-repo/pull/7',
};

function props(over: Partial<Draw> = {}): Draw {
  return {
    item,
    armed: false,
    actions: false,
    chips: [],
    status: null,
    closeLock: null,
    queue: null,
    mergeAction: null,
    close: null,
    renovate: null,
    renovateFix: null,
    dependabot: null,
    dependabotFix: null,
    autoMerge: null,
    update: null,
    ci: { model: ciPillModel({ cls: 'none', glyph: '', word: 'No checks' }) },
    merge: {
      status: 'mergeable',
      ci: 'success',
      conflict: {},
      earlier: '',
    },
    ...over,
  };
}

function draw(over: Partial<Draw> = {}) {
  const meta = document.createElement('div');
  meta.appendChild(document.createElement('span'));
  document.body.appendChild(meta);
  mounted.push(mount(StatusCell, { target: meta, props: props(over) }));
  const cell = meta.lastElementChild as HTMLElement;
  const slot = (selector: string) =>
    cell.querySelector<HTMLElement>(`:scope > ${selector}`);
  return {
    meta,
    cell,
    ciSlot: slot('.state-group > .ci-slot') as HTMLElement,
    waitSlot: slot('.wait-slot') as HTMLElement,
    bar: slot('.row-action-bar'),
  };
}

const mounted: ReturnType<typeof mount>[] = [];

// Without Svelte's comment anchors and scoping classes.
const markup = (el: Element) =>
  el.outerHTML
    .replace(/<!--.*?-->/g, '')
    .replace(/ ?svelte-\w+/g, '')
    .replace(/ class=""/g, '');

afterEach(async () => {
  await Promise.all(mounted.splice(0).map((each) => unmount(each)));
  document.body.innerHTML = '';
});

test('draws the cell at the end of the row, with its slots', () => {
  const { meta, cell, ciSlot, waitSlot, bar } = draw();

  expect(meta.lastElementChild).toBe(cell);
  const shown = cell.cloneNode(true) as HTMLElement;
  shown.querySelector('.ci-slot')?.replaceChildren();
  expect(markup(shown)).toBe(
    '<div class="status-cell">' +
      '<div class="state-group"><div class="ci-slot"></div>' +
      '<div class="attr-cluster"></div></div>' +
      '<div class="wait-slot"></div></div>',
  );
  expect(ciSlot.firstElementChild?.className).toContain('ci-pill none');
  expect(waitSlot).toBe(cell.querySelector('.wait-slot'));
  expect(bar).toBeNull();
});

test('an empty wait slot stays :empty', () => {
  const { waitSlot } = draw();

  expect(waitSlot.matches(':empty')).toBe(true);
});

test('keeps every part in its place, with the board appending last', () => {
  const { cell, waitSlot, bar } = draw({
    item: {
      ...item,
      runAwaitingApproval: 'waiting',
    },
    armed: true,
    actions: true,
    closeLock: { reason: 'No permission.' },
    merge: { status: 'blocked', ci: 'success', conflict: {}, earlier: '' },
  });
  const area = document.createElement('div');
  area.className = 'status-area';
  cell.insertBefore(area, waitSlot);
  const queue = document.createElement('div');
  queue.className = 'queue';
  cell.appendChild(queue);

  expect(cell.className.replace(/ svelte-\w+/, '')).toBe(
    'status-cell status-cell-armed',
  );
  expect([...cell.children].map((c) => c.classList[0])).toEqual([
    'state-group',
    'status-flags',
    'status-area',
    'wait-slot',
    'row-action-bar',
    'row-lock-cue',
    'queue',
  ]);
  expect(bar).toBe(cell.querySelector('.row-action-bar'));
  expect(bar?.childElementCount).toBe(0);
});

const waitingItem = {
  ...item,
  repo: 'demo-owner/demo-repo',
  number: 7,
  runAwaitingApproval: 'waiting',
};

test('a row waiting for approval ends its action bar with an Approve button that opens the pipeline', () => {
  const opened: HTMLElement[] = [];
  const { bar, cell } = draw({
    item: waitingItem,
    ci: {
      model: ciPillModel({ cls: 'none', glyph: '', word: 'Approval' }),
      onopen: (button) => opened.push(button),
    },
  });

  const button = bar?.lastElementChild as HTMLButtonElement;
  button.click();

  expect(button.tagName).toBe('BUTTON');
  expect(button.textContent).toBe('Approve');
  expect(button.getAttribute('aria-label')).toBe(
    'Approve held runs of demo-owner/demo-repo#7',
  );
  expect(button.getAttribute('aria-haspopup')).toBe('dialog');
  expect(opened).toEqual([button]);
  expect(cell.querySelector('a')).toBeNull();
});

test('draws no Approve button where the row has no pipeline to open', () => {
  const { bar } = draw({ item: waitingItem });

  expect(bar).toBeNull();
});

test.each([null, undefined, 'not_waiting', 'unknown', 'yes'] as const)(
  'draws no Approve button when the run answer is %s',
  (waiting) => {
    const { cell } = draw({
      item: { ...waitingItem, runAwaitingApproval: waiting },
      ci: {
        model: ciPillModel({ cls: 'none', glyph: '', word: 'No checks' }),
        onopen: () => {},
      },
    });

    expect(cell.querySelector('.row-action-approve')).toBeNull();
  },
);

test('a stopped auto-merge is the merge-state chip, its reason as text', () => {
  const { cell } = draw({
    merge: {
      status: 'mergeable',
      ci: 'success',
      conflict: {},
      earlier: '',
      stopped: { reason: 'The forge turned it off.', id: 'stopped-why' },
    },
  });
  const flags = cell.querySelector('.status-flags') as HTMLElement;

  expect(markup(flags)).toBe(
    '<div class="status-flags"><span class="merge-state">' +
      '<span class="merge-pill stopped"><span class="dot"></span><span class="merge-label">Stopped</span></span>' +
      '<span class="merge-where" id="stopped-why">The forge turned it off.</span>' +
      '</span></div>',
  );
  expect(cell.querySelector('.wait-slot')?.matches(':empty')).toBe(true);
});

test('a behind pull request has no pill, only its words for a screen reader (#8472)', () => {
  const { cell } = draw({
    merge: {
      status: 'mergeable',
      ci: 'success',
      conflict: {},
      earlier: '',
      behind: {
        text: 'Behind main. Bring it up to date to unlock Merge.',
        id: 'behind-why',
      },
    },
  });

  expect(cell.querySelector('.status-flags')).toBeNull();
  expect(cell.querySelector('.merge-pill')).toBeNull();
  expect(cell.querySelector('#behind-why')?.textContent?.trim()).toBe(
    'Behind main. Bring it up to date to unlock Merge.',
  );
  expect(cell.querySelector('.status-area')).toBeNull();
});

test('a locked Close is said in words', () => {
  const { cell } = draw({ closeLock: { reason: 'No permission.' } });

  expect(markup(cell.querySelector('.row-lock-cue') as Element)).toBe(
    '<span class="row-lock-cue row-action-note">' +
      '<span class="row-action-note-reason">Close locked</span>' +
      '<span class="row-action-note-next">No permission.</span></span>',
  );
});

test.each(['', null, undefined])(
  'a locked Close with reason %o says only that',
  (reason) => {
    const { cell } = draw({ closeLock: { reason } });

    expect(markup(cell.querySelector('.row-lock-cue') as Element)).toBe(
      '<span class="row-lock-cue row-action-note">' +
        '<span class="row-action-note-reason">Close locked</span></span>',
    );
  },
);

// The comment count is in the title cell (#8473), so the slot is the merge
// state's alone.
test('the merge state has the flags slot to itself', () => {
  const { cell } = draw({
    merge: { status: 'blocked', ci: 'success', conflict: {}, earlier: '' },
  });
  const flags = cell.querySelector('.status-flags') as HTMLElement;

  expect([...flags.children].map((c) => c.classList[0])).toEqual([
    'merge-pill',
  ]);
});

test('brings its own look', async () => {
  await page.viewport(1280, 800);
  const { cell, waitSlot, bar } = draw({
    item: { ...item, runAwaitingApproval: 'waiting' },
    actions: true,
    merge: { status: 'blocked', ci: 'success', conflict: {}, earlier: '' },
  });
  const style = (el: Element | null) => getComputedStyle(el as Element);

  expect(style(cell).display).toBe('flex');
  expect(style(cell.querySelector('.state-group')).gap).toBe('8px');
  expect(style(cell.querySelector('.status-flags')).flexDirection).toBe(
    'column',
  );
  expect(style(waitSlot).zIndex).toBe('1');
  // Beside the status the bar has no box of its own.
  expect(style(bar).display).toBe('contents');
});

test("on a phone the action bar is the card's last tier", async () => {
  await page.viewport(390, 800);
  const { bar } = draw({ actions: true });
  const style = getComputedStyle(bar as Element);

  expect(style.display).toBe('flex');
  expect(style.borderTopWidth).toBe('1px');
});

// A confirmed conflict has one way out, on the forge (#5886): the row's
// primary slot is a link to the pull request, named for the forge.
test('a conflict row draws Resolve as its one solid link', () => {
  const { bar } = draw({ resolve: true });
  const link = bar?.querySelector('a') as HTMLAnchorElement;

  expect(bar?.children).toHaveLength(1);
  expect(link.textContent).toBe('Resolve ↗');
  expect(link.getAttribute('aria-label')).toBe(
    'Resolve on GitHub (opens the pull request in a new tab)',
  );
  // The name starts with the visible word (label in name).
  expect(link.getAttribute('aria-label')?.startsWith('Resolve')).toBe(true);
  expect(link.href).toBe(item.url);
  expect(link.target).toBe('_blank');
  expect(link.rel).toBe('noopener noreferrer');
  expect(link.classList.contains('row-action')).toBe(true);
  expect(link.classList.contains('row-action-outlined')).toBe(false);
});

test('Resolve names the forge in its accessible name', () => {
  const { bar } = draw({
    resolve: true,
    item: { ...item, forge: 'forgejo' },
  });
  const link = bar?.querySelector('a') as HTMLAnchorElement;

  expect(link.getAttribute('aria-label')).toBe(
    'Resolve on Forgejo (opens the pull request in a new tab)',
  );
});

test('Resolve takes the last place, after Update branch and Merge', () => {
  const press = () => {};
  const { bar } = draw({
    resolve: true,
    update: { kind: 'open', press },
    mergeAction: { kind: 'open', id: 'merge-arm-x', press },
  });
  const order = [...(bar?.children ?? [])].map((c) =>
    c.classList.contains('row-action-resolve')
      ? 'resolve'
      : c.classList.contains('row-action-update')
        ? 'update'
        : 'merge',
  );

  expect(order.at(-1)).toBe('resolve');
  expect(order).toContain('update');
  expect(order).toContain('merge');
});

// A stopped auto-merge is fixed on the forge (#5886): the switch stays, and
// the row's one solid is a link out named for the forge.
test('a stopped row draws Open as its one solid link, last in the bar', () => {
  const press = () => {};
  const { bar } = draw({
    open: true,
    autoMerge: { on: true, busy: false, press },
  });
  const link = bar?.querySelector('a') as HTMLAnchorElement;

  expect(bar?.lastElementChild).toBe(link);
  expect(link.textContent).toBe('Open ↗');
  expect(link.getAttribute('aria-label')).toBe(
    'Open on GitHub (opens the pull request in a new tab)',
  );
  expect(link.href).toBe(item.url);
  expect(link.target).toBe('_blank');
  expect(link.classList.contains('row-action-outlined')).toBe(false);
  expect(bar?.querySelector('[role="switch"]')).not.toBeNull();
});

test('a live Merge keeps the one solid, so Open is not drawn', () => {
  const { bar } = draw({
    open: true,
    mergeAction: { kind: 'open', id: 'merge-arm-x', press: () => {} },
  });
  expect(bar?.querySelector('a.row-action-resolve')).toBeNull();
  expect(
    bar?.querySelector('.row-action-merge, [id="merge-arm-x"]'),
  ).not.toBeNull();
});

test("a bot's main rebase keeps the one solid, so Open is not drawn", () => {
  const { bar } = draw({
    open: true,
    renovate: { label: 'Rebase', pending: false, press: () => {} },
  });
  expect(bar?.querySelector('a.row-action-resolve')).toBeNull();
});

test('Update branch is outlined beside Open', () => {
  const { bar } = draw({
    open: true,
    update: { kind: 'open', press: () => {} },
  });
  const update = bar?.querySelector('.row-action-update') as HTMLElement;
  expect(update.classList.contains('row-action-outlined')).toBe(true);
});

test('draws no Resolve link unless the row asks for it', () => {
  const { bar } = draw();
  expect(bar).toBeNull();
});

// The action slot's floor is 93px and the track 132px (style.css), so the
// link has to fit it for the longest forge name too, at each width.
for (const forge of ['github', 'forgejo']) {
  for (const width of [390, 768, 1190]) {
    test(`Resolve for ${forge} fits the slot at ${width}px`, async () => {
      await page.viewport(width, 800);
      const { cell, bar } = draw({
        resolve: true,
        item: { ...item, forge },
      });
      const link = bar?.querySelector('a') as HTMLElement;
      const box = link.getBoundingClientRect();
      const cellBox = cell.getBoundingClientRect();

      expect(link.scrollWidth).toBeLessThanOrEqual(link.clientWidth + 1);
      expect(box.width).toBeLessThanOrEqual(132);
      expect(box.right).toBeLessThanOrEqual(window.innerWidth);
      expect(box.right).toBeLessThanOrEqual(cellBox.right + 1);
      expect(box.width).toBeLessThan(cellBox.width);
      expect(getComputedStyle(link).textDecorationLine).toBe('none');
    });
  }
}

// On a phone the link is the card's action tier and nothing more: a 44px
// target after the divider (4px margin, 10px padding, 1px border), the
// 59px every action row's bar takes (#5886). A taller link would grow the
// conflict row past that.
test('on a phone Resolve makes a 59px tier and is a 44px target', async () => {
  await page.viewport(390, 800);
  const { bar } = draw({ resolve: true });
  const link = bar?.querySelector('a') as HTMLElement;
  const style = getComputedStyle(bar as Element);

  expect(link.getBoundingClientRect().height).toBe(44);
  expect(Number.parseFloat(style.paddingTop)).toBe(10);
  expect(bar?.getBoundingClientRect().height).toBe(44 + 10 + 1);
  expect(Number.parseFloat(style.marginTop)).toBe(4);
});

// Auto-update is the second switch beside Auto-merge (#5886): the same switch
// widget, a fixed name, and its state in aria-checked.
test('Auto-update is a switch after Auto-merge, named by its fixed label', () => {
  const press = () => {};
  const { bar } = draw({
    actions: true,
    autoMerge: { on: true, busy: false, press },
    autoUpdate: { on: false, press },
  });
  const switches = [...(bar?.querySelectorAll('[role="switch"]') ?? [])];

  expect(switches.map((s) => s.textContent)).toEqual([
    'Auto-merge',
    'Auto-update',
  ]);
  expect(switches.map((s) => s.getAttribute('aria-checked'))).toEqual([
    'true',
    'false',
  ]);
  expect(switches[1]?.classList.contains('row-action-toggle')).toBe(true);
  expect(switches[1]?.classList.contains('row-action-outlined')).toBe(false);
});

test('a press on Auto-update sends where it is going and shows it at once', async () => {
  const presses: boolean[] = [];
  const { bar } = draw({
    autoMerge: { on: false, busy: false, press: () => {} },
    autoUpdate: { on: false, press: (to) => presses.push(to) },
  });
  const toggle = bar?.querySelectorAll<HTMLButtonElement>(
    '[role="switch"]',
  )[1] as HTMLButtonElement;

  toggle.click();
  await tick();
  expect(presses).toEqual([true]);
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(toggle.textContent).toBe('Auto-update');
});

test('an unavailable Auto-update is aria-disabled, focusable, and presses nothing', () => {
  const presses: boolean[] = [];
  const { bar } = draw({
    autoUpdate: {
      on: false,
      unavailable: 'Not allowed.',
      title: 'Not allowed.',
      press: (to) => presses.push(to),
    },
  });
  const toggle = bar?.querySelector('[role="switch"]') as HTMLButtonElement;

  toggle.click();
  expect(presses).toEqual([]);
  expect(toggle.getAttribute('aria-disabled')).toBe('true');
  expect(toggle.disabled).toBe(false);
  expect(toggle.title).toBe('Not allowed.');
});

test('a held run is amber with no failure edge or weight', () => {
  const { cell } = draw({
    ci: {
      model: ciPillModel({
        cls: 'failure',
        glyph: 'awaiting_approval',
        word: 'Approval',
        awaiting: true,
      }),
    },
  });
  const style = (selector: string) =>
    getComputedStyle(cell.querySelector(selector) as Element);

  expect(style('.ci-pill').fontWeight).toBe('500');
  expect(style('.ci-track').borderTopColor).toBe('rgba(0, 0, 0, 0)');
});

// On a row waiting for approval the next step is Approve, so it is the one
// filled button and what usually is stays outlined until the wait clears.
const filled = (cell: HTMLElement) =>
  [...cell.querySelectorAll<HTMLElement>('.row-action')]
    .filter((el) => {
      const probe = document.createElement('div');
      probe.style.background = 'var(--accent)';
      cell.appendChild(probe);
      const accent = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return getComputedStyle(el).backgroundColor === accent;
    })
    .map((el) => el.textContent?.trim());

const offers: [string, Partial<Draw>, string][] = [
  [
    'Merge',
    { mergeAction: { kind: 'open', id: 'merge-arm-x', press: () => {} } },
    'Merge',
  ],
  [
    "a bot's rebase",
    { renovate: { label: 'Rebase', pending: false, press: () => {} } },
    'Rebase',
  ],
  [
    'a rebase in the status block',
    {
      status: {
        id: 'why',
        message: 'Conflicts',
        next: null,
        fix: true,
        earlier: null,
      },
      renovateFix: { label: 'Rebase', pending: false, press: () => {} },
    },
    'Rebase',
  ],
  [
    'the queue button',
    { queue: { label: 'Queue merge', send: async () => true } },
    'Queue merge',
  ],
  ['Resolve', { resolve: true }, 'Resolve ↗'],
];

test.each(offers)(
  'Approve takes the fill from %s while the row waits for approval',
  (_, over, usual) => {
    const ci = {
      model: ciPillModel({ cls: 'none', glyph: '', word: 'Approval' }),
      onopen: () => {},
    };

    expect(filled(draw({ ...over, ci, item: waitingItem }).cell)).toEqual([
      'Approve',
    ]);
    expect(
      filled(
        draw({
          ...over,
          ci,
          item: { ...waitingItem, runAwaitingApproval: 'not_waiting' },
        }).cell,
      ),
    ).toEqual([usual]);
  },
);

const held = {
  ci: {
    model: ciPillModel({ cls: 'none', glyph: '', word: 'Approval' }),
    onopen: () => {},
  },
  item: waitingItem,
} satisfies Partial<Draw>;

// A pressed or pending button has no greyed look of its own, so it gives up
// the fill too.
const presses: [string, Partial<Draw>, string][] = [
  [
    "a bot's rebase",
    {
      renovate: {
        label: 'Rebase',
        pending: false,
        pressedLabel: 'Rebasing…',
        press: () => {},
      },
    },
    'Rebase',
  ],
  [
    'the queue button',
    { queue: { label: 'Queue merge', send: () => new Promise(() => {}) } },
    'Queue merge',
  ],
];

test.each(presses)(
  'Approve keeps the one fill after a press on %s',
  async (_, over, label) => {
    const { cell } = draw({ ...held, ...over });
    const button = [...cell.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === label,
    ) as HTMLButtonElement;

    button.click();
    await tick();

    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(filled(cell)).toEqual(['Approve']);
  },
);

// The board builds some of a row's buttons itself, and some end up outside the
// status cell.
function drawInRow(button: HTMLElement) {
  const { meta } = draw(held);
  meta.className = 'row';
  meta.appendChild(button);
  return meta;
}

test.each([false, true])(
  'Approve takes the fill from a button outside the status cell, pending %s',
  (pending) => {
    const rerun = buttonEl('row-action', 'Rerun failed');
    markPending(rerun, pending);

    expect(filled(drawInRow(rerun))).toEqual(['Approve']);
  },
);

test('a locked button keeps its own greyed look beside Approve', () => {
  const wrap = document.createElement('span');
  wrap.className = 'row-action-locked';
  const locked = buttonEl('row-action', 'Merge');
  markPending(locked, true);
  wrap.appendChild(locked);
  drawInRow(wrap);
  const alone = wrap.cloneNode(true) as HTMLElement;
  document.body.appendChild(alone);
  const look = (el: Element) => {
    const { backgroundColor, color, borderTopColor } = getComputedStyle(el);
    return { backgroundColor, color, borderTopColor };
  };

  expect(look(locked)).toEqual(look(alone.firstElementChild as Element));
});

test('a Retry on a locked button gives up its fill to Approve', () => {
  const wrap = document.createElement('span');
  wrap.className = 'row-action-locked';
  wrap.appendChild(buttonEl('row-action', 'Retry'));

  expect(filled(drawInRow(wrap))).toEqual(['Approve']);
});
