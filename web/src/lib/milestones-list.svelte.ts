import {
  type MilestoneQuery,
  type MilestonesRead,
  milestonesPath,
  readMilestones,
} from './milestones-read';
import {
  type KeptRow,
  type ListedMilestone,
  milestoneKey,
  withKept,
} from './milestones-view';

// How long typing has to pause before a search is asked for.
const SEARCH_PAUSE_MS = 250;

type Ready = Extract<MilestonesRead, { kind: 'ready' }>;

// Whether two queries pick the same rows; a new day alone does not.
const same = (a: MilestoneQuery, b: MilestoneQuery) =>
  milestonesPath(a) === milestonesPath({ ...b, today: a.today });

/**
 * The page of milestones on screen, read from the server. Only the newest ask
 * is taken, and a read that fails keeps what an earlier one brought. A row
 * closed or reopened here stays until the filters, sort or page change.
 */
export function createMilestonesList({
  query,
  given,
  searched,
}: {
  query: () => MilestoneQuery;
  // The page on screen is not the one asked for: the server gave the last one,
  // or a page turn failed.
  given: (page: number) => void;
  // Rows for another search are about to be drawn.
  searched: () => void;
}) {
  let phase = $state<'loading' | 'ready' | 'error' | 'signed-out'>('loading');
  // Why the list on screen could not be replaced by the one asked for.
  let message = $state('');
  // What was asked, with its answer. Raw: it is only ever replaced whole.
  let shown = $state.raw<{ query: MilestoneQuery; read: Ready } | null>(null);
  let asked = 0;
  let kept: KeptRow[] = [];
  // The last read failed, so what is on screen may be old.
  let stale = false;
  // What was last closed or reopened, what the forge last refused, and the
  // query on the page when it was said: a change of filter is done with both.
  let done = $state('');
  let refused = $state.raw<{ key: string; sentence: string } | null>(null);
  let saidFor: MilestoneQuery | undefined;
  let pause: ReturnType<typeof setTimeout> | undefined;

  function failed(wanted: MilestoneQuery, why: string) {
    if (!shown) {
      phase = 'error';
      message = why;
      return;
    }
    // A failed re-read of the rows on screen says nothing.
    message = same(wanted, shown.query) ? '' : why;
    // A page turn that failed goes back, so a later read doesn't move on.
    const { page } = shown.query;
    if (wanted.page !== page && same({ ...wanted, page }, shown.query))
      given(page);
  }

  // A read for other rows lets go of the ones held.
  function withHeld(wanted: MilestoneQuery, read: Ready): Ready {
    if (shown && !same(wanted, shown.query)) kept = [];
    if (saidFor && !same(wanted, saidFor)) {
      done = '';
      refused = null;
      saidFor = undefined;
    }
    if (kept.length === 0) return read;
    // Closing the last row of the last page leaves no such page: the rows held
    // stay, and the page stays where it was.
    const gone = read.page !== wanted.page;
    return {
      ...read,
      page: wanted.page,
      milestones: withKept(gone ? [] : read.milestones, kept),
    };
  }

  function take(wanted: MilestoneQuery, answer: Ready) {
    const read = withHeld(wanted, answer);
    const before = shown?.query.filters.search.trim() ?? '';
    // Kept with the page the server gave, which is the one on screen.
    shown = { query: { ...wanted, page: read.page }, read };
    phase = 'ready';
    message = '';
    if (read.page !== wanted.page) given(read.page);
    if (wanted.filters.search.trim() !== before) searched();
  }

  // Outdates the reads on their way, and a search still waiting.
  function supersede() {
    clearTimeout(pause);
    return ++asked;
  }

  async function load() {
    const mine = supersede();
    const wanted = query();
    const read = await readMilestones(wanted);
    if (mine !== asked) return;
    stale = read.kind !== 'ready' && read.kind !== 'signed-out';
    if (read.kind === 'ready') take(wanted, read);
    else if (read.kind === 'signed-out') phase = 'signed-out';
    else failed(wanted, read.message);
  }

  function forget(m: ListedMilestone) {
    if (refused?.key === milestoneKey(m)) refused = null;
  }

  // Not if the rows on screen, or the ones asked for, are others by now.
  function keep(view: typeof shown, at: number, row: ListedMilestone) {
    if (!view || !shown) return;
    if (!same(view.query, shown.query) || !same(view.query, query())) return;
    const others = kept.filter(
      (k) => milestoneKey(k.row) !== milestoneKey(row),
    );
    kept = [...others, { row, at }];
    const milestones = shown.read.milestones.map((r) =>
      milestoneKey(r) === milestoneKey(row) ? row : r,
    );
    shown = { query: shown.query, read: { ...shown.read, milestones } };
  }

  /**
   * Call before asking the forge to change a row. What it returns takes the
   * answer: the row as it now is, which holds its place while the list is read
   * again, or why it was refused.
   */
  function hold(m: ListedMilestone) {
    const view = shown;
    const at =
      view?.read.milestones.findIndex(
        (r) => milestoneKey(r) === milestoneKey(m),
      ) ?? 0;
    forget(m);
    return {
      done(row: ListedMilestone, sentence: string) {
        keep(view, at, row);
        done = sentence;
        saidFor = query();
        void load();
      },
      refused(sentence: string) {
        refused = { key: milestoneKey(m), sentence };
        saidFor = query();
      },
    };
  }

  return {
    get phase() {
      return phase;
    },
    get message() {
      return message;
    },
    get shown() {
      return shown;
    },
    get stale() {
      return stale;
    },
    get done() {
      return done;
    },
    get refused() {
      return refused;
    },
    hold,
    forget,
    load,
    loadAfterPause() {
      supersede();
      pause = setTimeout(load, SEARCH_PAUSE_MS);
    },
    stop: supersede,
  };
}
