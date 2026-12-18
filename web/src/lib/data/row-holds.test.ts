/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { EARLIER_ROW_WHY } from '../earlier-data';
import { createIssueRows, createPullRows } from './row-holds';

type Item = {
  forge: string;
  repo: string;
  number: number;
  title: string;
  author: string;
  createdAt: string;
  updatedAt: string;
};

const item = (number: number, title = `t${number}`): Item => ({
  forge: 'github',
  repo: 'a/b',
  number,
  title,
  author: 'u',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
});
const key = (n: number) => `github:a/b#${n}`;
const numbers = (items: Item[]) => items.map((i) => i.number);
const titles = (items: Item[]) => items.map((i) => i.title);

// What the page would see and do. Every flag is off, so nothing holds.
function page() {
  const log: string[] = [];
  const cued: string[][] = [];
  const glided: string[] = [];
  const state = {
    paused: false as boolean,
    pointer: false as boolean,
    frozen: false as boolean,
    holds: false as boolean,
    dialog: null as string | null,
    reverse: false as boolean,
    hidden: [] as number[],
  };
  const base = {
    sort: (items: Item[]) => (state.reverse ? [...items].reverse() : items),
    listed: (i: Item) => !state.hidden.includes(i.number),
    adopt: () => log.push('adopt'),
    announce: (d: {
      added: number;
      removed: number;
      changed: Map<string, string[]>;
    }) => log.push(`announce +${d.added} -${d.removed} ~${d.changed.size}`),
    offer: (change: string) => log.push(`offer ${change}`),
    idle: () => log.push('idle'),
    // Kept apart from the log: what the page marks once a draw has landed.
    cue: (changes: { key: string; fields: string[] }[]) =>
      cued.push(changes.map((c) => `${c.key} ${c.fields.join()}`)),
    // Rows that come, go or move are played while the draw happens.
    glide: (
      change: { added: Set<string>; removed: Set<string> },
      draw: () => void,
    ) => {
      glided.push(`+${[...change.added]} -${[...change.removed]}`);
      draw();
    },
  };
  return { log, state, base, cued, glided };
}

function pulls() {
  const p = page();
  const forge = { answering: true };
  const rows = createPullRows<Item>({
    ...p.base,
    answering: () => forge.answering,
    draw: (keepPage) => p.log.push(keepPage ? 'draw keep' : 'draw first page'),
    paused: () => p.state.paused,
    listHeld: () => p.state.pointer,
    frozen: () => p.state.frozen,
    followDialog: () => p.state.dialog,
    dropFailures: (k) => p.log.push(`drop ${k}`),
    refreshDialogChrome: () => p.log.push('chrome'),
  });
  const ingest = (items: Item[], asked = false, bot: number[] = []) => {
    p.log.length = 0;
    p.cued.length = 0;
    p.glided.length = 0;
    rows.ingest(items, asked, new Set(bot.map(key)));
  };
  return { ...p, rows, ingest, forge };
}

function issues() {
  const p = page();
  const rows = createIssueRows<Item>({
    ...p.base,
    draw: () => p.log.push('draw'),
    drawFirst: () => p.log.push('draw first'),
    holds: () => p.state.holds,
    replaceRows: (items) => p.log.push(`replace ${numbers(items).join()}`),
  });
  const ingest = (items: Item[], asked = false) => {
    p.log.length = 0;
    p.cued.length = 0;
    p.glided.length = 0;
    rows.ingest(items, asked);
  };
  return { ...p, rows, ingest };
}

describe('pull requests', () => {
  test('the first list lands, even paused, without a title offer before it', () => {
    const h = pulls();
    h.state.paused = true;
    expect(h.rows.shown.landed).toBe(false);
    h.ingest([item(1)]);
    expect(numbers(h.rows.shown.items)).toEqual([1]);
    expect(h.log).toEqual(['draw first page']);
  });

  test('rows added later land at once, announced', () => {
    const h = pulls();
    h.ingest([item(1)]);
    h.ingest([item(1), item(2)]);
    expect(numbers(h.rows.shown.items)).toEqual([1, 2]);
    expect(h.log).toEqual(['draw keep', 'announce +1 -0 ~0', 'offer all']);
    expect(h.rows.waiting).toBe(false);
  });

  test('only what the filters show is announced', () => {
    const h = pulls();
    h.ingest([item(1)]);
    h.state.hidden = [2];
    h.ingest([item(1), item(2)]);
    expect(h.log).toContain('announce +0 -0 ~0');
  });

  test('a resting pointer holds the rows but not their content', () => {
    const h = pulls();
    h.ingest([item(1), item(2)]);
    h.state.pointer = true;
    h.ingest([item(3), item(1, 'new'), item(2)]);
    expect(titles(h.rows.shown.items)).toEqual(['new', 't2']);
    expect(h.rows.waiting).toBe(true);
    h.state.pointer = false;
    h.rows.reconcile();
    expect(numbers(h.rows.shown.items)).toEqual([3, 1, 2]);
    expect(h.rows.waiting).toBe(false);
  });

  test('a content change alone leaves nothing waiting', () => {
    const h = pulls();
    h.ingest([item(1)]);
    h.state.pointer = true;
    h.ingest([item(1, 'new')]);
    expect(h.rows.waiting).toBe(false);
    expect(h.log).toEqual(['draw keep', 'offer titles']);
  });

  test('a snapshot that changes nothing draws nothing', () => {
    const h = pulls();
    h.ingest([item(1)]);
    h.ingest([item(1)]);
    expect(h.log).toEqual(['idle', 'offer none']);
  });

  for (const hold of ['frozen', 'paused'] as const) {
    test(`${hold} holds content as well as rows`, () => {
      const h = pulls();
      h.ingest([item(1)]);
      h.state[hold] = true;
      h.ingest([item(1, 'new'), item(2)]);
      expect(titles(h.rows.shown.items)).toEqual(['t1']);
      expect(h.log).toEqual(['chrome', 'idle', 'offer none']);
      h.state[hold] = false;
      h.rows.reconcile();
      expect(titles(h.rows.shown.items)).toEqual(['new', 't2']);
    });
  }

  test('a refresh the user asked for beats the pause and the pointer', () => {
    const h = pulls();
    h.ingest([item(1), item(2)]);
    h.state.paused = true;
    h.state.pointer = true;
    h.ingest([item(2)], true);
    expect(numbers(h.rows.shown.items)).toEqual([2]);
    expect(h.log).toEqual([`drop ${key(1)}`, 'draw first page', 'offer all']);
  });

  test('it does not beat an action in flight, and still counts later', () => {
    const h = pulls();
    h.ingest([item(1), item(2)]);
    h.state.frozen = true;
    h.ingest([item(2)], true);
    expect(numbers(h.rows.shown.items)).toEqual([1, 2]);
    h.ingest([item(2)]);
    h.state.frozen = false;
    h.state.pointer = true;
    h.rows.reconcile();
    expect(numbers(h.rows.shown.items)).toEqual([2]);
    // Used up: the next poll waits for the pointer again.
    h.ingest([item(2), item(3)]);
    expect(numbers(h.rows.shown.items)).toEqual([2]);
  });

  test('a row a bot moved on takes its data while the board is held', () => {
    const h = pulls();
    h.ingest([item(1), item(2)]);
    h.state.frozen = true;
    h.ingest([item(1, 'one'), item(2, 'two')], false, [2]);
    expect(titles(h.rows.shown.items)).toEqual(['t1', 'two']);
    expect(h.log).toEqual(['draw keep', 'chrome', 'offer titles']);
    // Once only.
    h.ingest([item(1, 'one'), item(2, 'three')]);
    expect(titles(h.rows.shown.items)).toEqual(['t1', 'two']);
  });

  test('the open dialog’s row follows it while the board is held', () => {
    const h = pulls();
    h.ingest([item(1), item(2)]);
    h.state.frozen = true;
    h.state.dialog = key(1);
    h.ingest([item(1, 'one'), item(2, 'two')]);
    expect(titles(h.rows.shown.items)).toEqual(['one', 't2']);
  });

  test('a failure retired mid-landing may settle the board itself', () => {
    const p = page();
    let rows: ReturnType<typeof createPullRows<Item>>;
    let again = true;
    rows = createPullRows<Item>({
      ...p.base,
      draw: () => {},
      paused: () => false,
      listHeld: () => false,
      frozen: () => false,
      followDialog: () => null,
      dropFailures: () => {
        if (!again) return;
        again = false;
        rows.reconcile();
      },
      refreshDialogChrome: () => {},
      answering: () => true,
    });
    rows.ingest([item(1), item(2)], false, new Set());
    rows.ingest([item(2)], true, new Set());
    expect(numbers(rows.shown.items)).toEqual([2]);
    again = true;
    rows.ingest([item(3)], false, new Set());
    expect(numbers(rows.shown.items)).toEqual([3]);
  });

  test('applying what waits sorts the server order, without drawing', () => {
    const h = pulls();
    h.ingest([item(1), item(2)]);
    h.state.frozen = true;
    h.ingest([item(2), item(3)], true);
    h.state.reverse = true;
    h.log.length = 0;
    h.rows.applyPending();
    expect(numbers(h.rows.shown.items)).toEqual([3, 2]);
    expect(h.log).toEqual([`drop ${key(1)}`, 'offer titles', 'adopt']);
    expect(h.rows.waiting).toBe(false);
    expect(numbers(h.rows.raw)).toEqual([2, 3]);
    // The user's refresh is spent: a pause holds the next one.
    h.state.frozen = false;
    h.state.paused = true;
    h.ingest([item(4)]);
    expect(numbers(h.rows.shown.items)).toEqual([3, 2]);
  });

  test('applying can leave the choices to the caller', () => {
    const h = pulls();
    h.ingest([item(1)]);
    h.log.length = 0;
    h.rows.applyPending(false);
    expect(h.log).toEqual(['adopt']);
  });

  test('a closed row leaves every copy, and a reopened one goes back', () => {
    const h = pulls();
    h.ingest([item(1), item(2), item(3)]);
    h.state.pointer = true;
    h.ingest([item(4), item(1), item(2), item(3)]);
    h.log.length = 0;
    h.rows.dropClosed(key(2));
    expect(numbers(h.rows.shown.items)).toEqual([1, 3]);
    expect(numbers(h.rows.raw)).toEqual([4, 1, 3]);
    expect(h.log).toEqual(['draw keep']);
    h.rows.restoreReopened(item(2));
    expect(numbers(h.rows.shown.items)).toEqual([1, 2, 3]);
    expect(numbers(h.rows.raw)).toEqual([2, 4, 1, 3]);
    // The waiting list lost it too.
    h.state.pointer = false;
    h.rows.reconcile();
    expect(numbers(h.rows.shown.items)).toEqual([4, 1, 3]);
  });

  test('a row that was not closed here is not put back', () => {
    const h = pulls();
    h.ingest([item(1)]);
    h.log.length = 0;
    h.rows.restoreReopened(item(2));
    expect(numbers(h.rows.shown.items)).toEqual([1]);
    expect(h.log).toEqual([]);
  });

  test('a closed row that a snapshot already brought back stays single', () => {
    const h = pulls();
    h.ingest([item(1)]);
    h.rows.dropClosed(key(1));
    h.ingest([item(1)], true);
    h.log.length = 0;
    h.rows.restoreReopened(item(1));
    expect(numbers(h.rows.shown.items)).toEqual([1]);
    expect(h.log).toEqual([]);
  });

  test('a new list takes the page’s sort and keeps the server’s order', () => {
    const h = pulls();
    h.state.reverse = true;
    h.ingest([item(1), item(2)]);
    expect(numbers(h.rows.shown.items)).toEqual([2, 1]);
    expect(numbers(h.rows.raw)).toEqual([1, 2]);
  });

  test('a change to the copies reaches the raw, the waiting list and the screen', () => {
    const h = pulls();
    h.ingest([item(1)]);
    h.state.frozen = true;
    h.ingest([{ ...item(1) }, item(2)]);
    expect(h.rows.copies().map(numbers)).toEqual([[1, 2], [1, 2], [1]]);
  });
});

describe('copies and the rows on screen', () => {
  test('a change to the copies reaches the rows still on screen', () => {
    const h = pulls();
    h.ingest([item(1)]);
    const onScreen = h.rows.shown.items[0];
    h.state.frozen = true;
    h.ingest([{ ...item(1) }]);
    expect(h.rows.shown.items[0]).toBe(onScreen);
    expect(h.rows.copies().some((list) => list.includes(onScreen))).toBe(true);
  });
});

describe('issues', () => {
  test('the board is drawn once even with no issues', () => {
    const h = issues();
    h.ingest([]);
    expect(h.log).toEqual(['draw first']);
    h.ingest([]);
    expect(h.log).toEqual(['adopt', 'idle', 'offer none']);
  });

  test('rows added later land at once, announced', () => {
    const h = issues();
    h.ingest([item(1)]);
    h.ingest([item(1), item(2)]);
    expect(numbers(h.rows.shown.items)).toEqual([1, 2]);
    expect(h.log).toEqual(['announce +1 -0 ~0', 'draw', 'offer all']);
  });

  test('a change the filters keep off screen waits for nothing', () => {
    const h = issues();
    h.ingest([item(1)]);
    h.state.hidden = [2];
    h.state.holds = true;
    h.ingest([item(1), item(2)]);
    expect(numbers(h.rows.shown.items)).toEqual([1, 2]);
    expect(h.log).toEqual(['adopt', 'idle', 'offer all']);
    expect(h.rows.waiting).toBe(false);
  });

  test('a hold keeps the rows and replaces the changed ones in place', () => {
    const h = issues();
    h.ingest([item(1), item(2)]);
    h.state.holds = true;
    h.ingest([item(3), item(1, 'new'), item(2)]);
    expect(titles(h.rows.shown.items)).toEqual(['new', 't2']);
    expect(h.log).toEqual(['replace 1', 'offer titles']);
    expect(h.rows.waiting).toBe(true);
    h.state.holds = false;
    h.rows.reconcile();
    expect(numbers(h.rows.shown.items)).toEqual([3, 1, 2]);
  });

  test('a held content change alone leaves nothing waiting', () => {
    const h = issues();
    h.ingest([item(1)]);
    h.state.holds = true;
    h.ingest([item(1, 'new')]);
    expect(h.rows.waiting).toBe(false);
    expect(titles(h.rows.shown.items)).toEqual(['new']);
  });

  test('a refresh the user asked for beats the hold, once', () => {
    const h = issues();
    h.ingest([item(1)]);
    h.state.holds = true;
    h.ingest([item(2)], true);
    expect(numbers(h.rows.shown.items)).toEqual([2]);
    expect(h.log).toEqual(['draw', 'offer titles']);
    h.ingest([item(3)]);
    expect(numbers(h.rows.shown.items)).toEqual([2]);
  });

  test('applying what waits sorts the server order, without drawing', () => {
    const h = issues();
    h.ingest([item(1)]);
    h.state.holds = true;
    h.ingest([item(2), item(3)]);
    h.state.reverse = true;
    h.log.length = 0;
    h.rows.applyPending();
    expect(numbers(h.rows.shown.items)).toEqual([3, 2]);
    expect(h.log).toEqual(['offer all', 'adopt']);
    expect(h.rows.waiting).toBe(false);
    expect(numbers(h.rows.raw)).toEqual([2, 3]);
  });
});

// The server's sentence on a row it carried over, which stops being true once
// the forge answers again (#7832).
const SERVER_WHY = "The forge isn't answering yet.";
const carried = {
  code: 'forge_unreachable',
  message: SERVER_WHY,
  next: 'It updates when the forge answers.',
};
const stale = (n: number) => ({
  ...item(n),
  status: carried,
  allowedActions: [{ action: 'merge', blocked: carried }],
});
const fresh = (n: number) => ({
  ...item(n, 'renamed'),
  allowedActions: [{ action: 'merge' }],
});

describe('held rows after their forge recovers', () => {
  const held = () => {
    const h = pulls();
    h.ingest([stale(1)]);
    h.state.paused = true;
    return h;
  };
  const shown = (h: ReturnType<typeof pulls>) =>
    h.rows.shown.items[0] as ReturnType<typeof stale>;

  test('no longer say the forge is not answering, and stay held', () => {
    const h = held();

    h.ingest([fresh(1)]);

    expect(shown(h).title).toBe('t1');
    expect<object>(shown(h).status).toEqual({
      code: 'forge_unreachable',
      message: EARLIER_ROW_WHY,
    });
    expect<object>(shown(h).allowedActions[0].blocked).toEqual({
      code: 'forge_unreachable',
      message: EARLIER_ROW_WHY,
    });
    expect(h.log).toContain('draw keep');
  });

  test('keep the server sentence while the forge is still down', () => {
    const h = held();

    h.ingest([stale(1)]);

    expect(shown(h).status.message).toBe(SERVER_WHY);
    expect(h.log).not.toContain('draw keep');
  });

  test('are rewritten once, not on every later snapshot', () => {
    const h = held();
    h.ingest([fresh(1)]);

    h.ingest([fresh(1)]);

    expect(h.log).not.toContain('draw keep');
  });

  test('are restated after the newest list dropped them', () => {
    const h = held();

    h.ingest([fresh(2)]);

    expect(shown(h).title).toBe('t1');
    expect(shown(h).status.message).toBe(EARLIER_ROW_WHY);
    expect(shown(h).allowedActions[0].blocked.message).toBe(EARLIER_ROW_WHY);
  });

  test('are restated when the pointer holds a list that dropped them', () => {
    const h = pulls();
    h.ingest([stale(1), stale(2)]);
    h.state.pointer = true;

    h.ingest([fresh(2)]);

    expect(shown(h).status.message).toBe(EARLIER_ROW_WHY);
    expect(h.log).toContain('draw keep');
  });

  test('keep the server sentence when dropped while the forge is down', () => {
    const h = held();
    h.forge.answering = false;

    h.ingest([]);

    expect(shown(h).status.message).toBe(SERVER_WHY);
  });
});

describe('the change cue', () => {
  test('a pull request changed in place is cued once it is drawn', () => {
    const h = pulls();
    h.ingest([item(1), item(2)]);
    h.ingest([item(1, 'new'), item(2)]);
    expect(h.cued).toEqual([[`${key(1)} title`]]);
    expect(h.log).toEqual(['draw keep', 'offer titles']);
  });

  test('a resting pointer still lets the content change be cued', () => {
    const h = pulls();
    h.ingest([item(1)]);
    h.state.pointer = true;
    h.ingest([item(1, 'new')]);
    expect(h.cued).toEqual([[`${key(1)} title`]]);
  });

  test('the first list, an unchanged one and a held one cue nothing', () => {
    const h = pulls();
    h.ingest([item(1)]);
    expect(h.cued).toEqual([]);
    h.ingest([item(1)]);
    expect(h.cued).toEqual([]);
    h.state.frozen = true;
    h.ingest([item(1, 'new')]);
    expect(h.cued).toEqual([]);
  });

  test('a row that lands with rows added is cued too', () => {
    const h = pulls();
    h.ingest([item(1)]);
    h.ingest([item(1, 'new'), item(2)]);
    expect(h.cued).toEqual([[`${key(1)} title`]]);
  });

  test('a refresh the user asked for cues what changed', () => {
    const h = pulls();
    h.ingest([item(1), item(2)]);
    h.ingest([item(1, 'new'), item(2)], true);
    expect(h.cued).toEqual([[`${key(1)} title`]]);
  });

  test('a held board cues only the row it let through', () => {
    const h = pulls();
    h.ingest([item(1), item(2)]);
    h.state.frozen = true;
    h.ingest([item(1, 'one'), item(2, 'two')], false, [2]);
    expect(h.cued).toEqual([[`${key(2)} title`]]);
  });

  test('an issue changed in place is cued after its row is drawn again', () => {
    const h = issues();
    h.ingest([item(1), item(2)]);
    h.ingest([item(1), item(2, 'new')]);
    expect(h.log).toEqual(['replace 2', 'offer titles']);
    expect(h.cued).toEqual([[`${key(2)} title`]]);
  });

  test('an issue list that redraws cues its changed rows', () => {
    const h = issues();
    h.ingest([item(1)]);
    h.ingest([item(1, 'new'), item(2)]);
    expect(h.cued).toEqual([[`${key(1)} title`]]);
  });

  test('a held issue list and the first draw cue nothing', () => {
    const h = issues();
    h.ingest([item(1)]);
    expect(h.cued).toEqual([]);
    h.state.holds = true;
    h.ingest([item(2), item(1)]);
    expect(h.cued).toEqual([]);
  });
});

describe('row motion', () => {
  test('rows added, removed or moved are glided while the list is drawn', () => {
    const h = pulls();
    h.ingest([item(1), item(2)]);
    h.ingest([item(3), item(1)]);
    expect(h.glided).toEqual([`+${key(3)} -${key(2)}`]);
    expect(h.log).toContain('draw keep');
  });

  test('a reorder alone is glided with nothing added or removed', () => {
    const h = pulls();
    h.ingest([item(1), item(2)]);
    h.ingest([item(2), item(1)]);
    expect(h.glided).toEqual(['+ -']);
  });

  test('only what the filters show counts as added', () => {
    const h = pulls();
    h.ingest([item(1)]);
    h.state.hidden = [2];
    h.ingest([item(1), item(2)]);
    expect(h.glided).toEqual(['+ -']);
  });

  test('the first list, a content change and a refresh asked for are not glided', () => {
    const h = pulls();
    h.ingest([item(1), item(2)]);
    expect(h.glided).toEqual([]);
    h.ingest([item(1, 'new'), item(2)]);
    expect(h.glided).toEqual([]);
    h.ingest([item(3), item(1), item(2)], true);
    expect(h.glided).toEqual([]);
  });

  test('a held list is not glided, and is when the hold lifts', () => {
    const h = pulls();
    h.ingest([item(1), item(2)]);
    h.state.pointer = true;
    h.ingest([item(3), item(1), item(2)]);
    expect(h.glided).toEqual([]);
    h.state.pointer = false;
    h.rows.reconcile();
    expect(h.glided).toEqual([`+${key(3)} -`]);
  });

  test('an issue list that lands rows is glided, a held or asked one is not', () => {
    const h = issues();
    h.ingest([item(1), item(2)]);
    expect(h.glided).toEqual([]);
    h.state.holds = true;
    h.ingest([item(3), item(1), item(2)]);
    expect(h.glided).toEqual([]);
    h.state.holds = false;
    h.rows.reconcile();
    expect(h.glided).toEqual([`+${key(3)} -`]);
    h.ingest([item(4), item(3), item(1), item(2)], true);
    expect(h.glided).toEqual([]);
  });

  test('an issue changed in place is not glided', () => {
    const h = issues();
    h.ingest([item(1), item(2)]);
    h.ingest([item(1, 'new'), item(2)]);
    expect(h.glided).toEqual([]);
  });
});
