import { type ReleaseQuery, releasesPath } from '../../releases-view';
import { DURATION } from '../../ui/motion';
import { type ReleasesRead, readReleases } from './releases-read';

type Reply = Extract<ReleasesRead, { kind: 'ready' }>['reply'];

// Whether two queries pick the same rows; a later "now" alone does not.
const same = (a: ReleaseQuery, b: ReleaseQuery) =>
  releasesPath(a) === releasesPath({ ...b, now: a.now });

// For a read nobody asked for: whether the rows must stay as they are, and
// what to do with one that was not drawn.
type Hold = { held: () => boolean; dropped: () => void };

/**
 * The page of published releases on screen. Only the newest ask is taken, and a
 * read that fails keeps what an earlier one brought.
 */
export function createReleasesList({
  query,
  given,
  read = readReleases,
}: {
  query: () => ReleaseQuery;
  // The page on screen is not the one asked for: the server gave another, or a
  // page turn failed.
  given: (page: number) => void;
  read?: (query: ReleaseQuery) => Promise<ReleasesRead>;
}) {
  let phase = $state<'loading' | 'ready' | 'error' | 'signed-out'>('loading');
  // Why what is on screen could not be replaced by what was asked for.
  let message = $state('');
  // What was asked, with its answer. Raw: it is only ever replaced whole.
  let shown = $state.raw<{ query: ReleaseQuery; reply: Reply } | null>(null);
  let asked = 0;
  let pause: ReturnType<typeof setTimeout> | undefined;

  function failed(wanted: ReleaseQuery, why: string) {
    message = why;
    if (!shown) {
      phase = 'error';
      return;
    }
    // A failed re-read of the rows on screen says nothing.
    if (same(wanted, shown.query)) message = '';
    // A page turn that failed goes back, so a later read doesn't move on.
    const { page } = shown.query;
    if (wanted.page !== page && same({ ...wanted, page }, shown.query))
      given(page);
  }

  function take(wanted: ReleaseQuery, reply: Reply) {
    // Kept with the page the server gave, which is the one on screen.
    shown = { query: { ...wanted, page: reply.page }, reply };
    phase = 'ready';
    message = '';
    if (reply.page !== wanted.page) given(reply.page);
  }

  // Outdates the reads on their way, and a search still waiting.
  function supersede() {
    clearTimeout(pause);
    return ++asked;
  }

  async function load(hold?: Hold) {
    const mine = supersede();
    const wanted = query();
    const got = await read(wanted);
    if (mine !== asked) return;
    // The list came into use while this re-read of it was on its way.
    if (hold?.held() && shown && same(wanted, shown.query)) {
      hold.dropped();
      return;
    }
    if (got.kind === 'ready') take(wanted, got.reply);
    else if (got.kind === 'signed-out') phase = 'signed-out';
    else failed(wanted, got.message);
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
      pause = setTimeout(() => load(), DURATION.searchPause);
    },
    stop: supersede,
  };
}
