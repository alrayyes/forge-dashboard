import {
  type MilestoneQuery,
  type MilestonesRead,
  milestonesPath,
  readMilestones,
} from './milestones-read';

// How long typing has to pause before a search is asked for.
const SEARCH_PAUSE_MS = 250;

type Ready = Extract<MilestonesRead, { kind: 'ready' }>;

// Whether two queries pick the same rows; a new day alone does not.
const same = (a: MilestoneQuery, b: MilestoneQuery) =>
  milestonesPath(a) === milestonesPath({ ...b, today: a.today });

/**
 * The page of milestones on screen, read from the server. Only the newest ask
 * is taken, and a read that fails keeps what an earlier one brought.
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

  function take(wanted: MilestoneQuery, read: Ready) {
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
    load,
    loadAfterPause() {
      supersede();
      pause = setTimeout(load, SEARCH_PAUSE_MS);
    },
    stop: supersede,
  };
}
