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
  // What was last closed or reopened, in words.
  let done = $state('');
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
    if (shown && !same(wanted, shown.query)) {
      kept = [];
      done = '';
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
    if (read.kind === 'ready') take(wanted, read);
    else if (read.kind === 'signed-out') phase = 'signed-out';
    else failed(wanted, read.message);
  }

  /**
   * Call before asking the forge to change a row. What it returns takes the
   * row as it now is, holds its place and reads the list again.
   */
  function hold(m: ListedMilestone) {
    const view = shown;
    const at =
      view?.read.milestones.findIndex(
        (r) => milestoneKey(r) === milestoneKey(m),
      ) ?? 0;
    return (row: ListedMilestone, sentence: string) => {
      // Not if the rows on screen are others by now.
      if (view && shown && same(view.query, shown.query)) {
        const others = kept.filter(
          (k) => milestoneKey(k.row) !== milestoneKey(row),
        );
        kept = [...others, { row, at }];
        const milestones = shown.read.milestones.map((r) =>
          milestoneKey(r) === milestoneKey(row) ? row : r,
        );
        shown = { query: shown.query, read: { ...shown.read, milestones } };
        done = sentence;
      }
      void load();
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
    get done() {
      return done;
    },
    hold,
    load,
    loadAfterPause() {
      supersede();
      pause = setTimeout(load, SEARCH_PAUSE_MS);
    },
    stop: supersede,
  };
}
