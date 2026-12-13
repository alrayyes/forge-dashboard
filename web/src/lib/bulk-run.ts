// A bulk run's progress, and the rows asked for since it began, by the run or
// by hand, so the run asks for none of them again (#5134).
type BulkRun = { done: number; total: number; sent: Set<string> };

// The one run an action can have going. Rebase all, Update all and Rerun
// failed checks each hold one, and the page reads it to label the button.
export type BulkRunHolder = {
  current: () => BulkRun | null;
  active: () => boolean;
  // A row asked for outside the run, so the run skips it.
  markSent: (key: string) => void;
  set: (run: BulkRun | null) => void;
};

export function createBulkRun(): BulkRunHolder {
  let run: BulkRun | null = null;
  return {
    current: () => run,
    active: () => run !== null,
    markSent(key) {
      run?.sent.add(key);
    },
    set(next) {
      run = next;
    },
  };
}

// How many requests a bulk run keeps in flight at once on one forge. Every
// forge's rows run on a pool of this width of their own, so two forges never
// share one. Fixed and small on purpose: a forge refuses a burst of concurrent
// writes under its own limits. The page doesn't branch on a forge's name, so a
// forge with a different width would have the server send it.
const BULK_WIDTH = 2;

export function forgeWidth(_forge: string): number {
  return BULK_WIDTH;
}

// What a forge allows right now, read before each request starts: `go` up to
// its width, `one` at a time (the budget is running low), `stop` to start none.
export type Pace = 'go' | 'one' | 'stop';

export type BulkResult<Item, Answer> = {
  // The rows sent, so a row held back for the forge's limit is not in it.
  total: number;
  // In the rows' order, not the order they finished in.
  answers: { item: Item; answer: Answer }[];
  // A send that threw. The rest carried on.
  failures: { item: Item; error: unknown }[];
  // Rows never sent because their forge said stop.
  held: Item[];
};

// A few at a time per forge, each forge on its own width, so a page of rows is
// done in seconds and a forge still sees a bounded trickle. Rows asked for since
// the run began are skipped and left out of the total. Rows whose forge says stop
// are returned in `held`, unsent, for the caller to queue, and so are the rows
// of a forge whose answer said rate limited, from that answer on. The run is cleared
// before this returns. Null when a run is already going.
export async function runBulk<Item, Answer>(
  holder: BulkRunHolder,
  items: Item[],
  options: {
    key: (item: Item) => string;
    send: (item: Item) => Promise<Answer>;
    // Called as the run starts and after each row, with the run in place.
    changed: () => void;
    // The forge a row goes to. Without it every row shares one lane.
    forge?: (item: Item) => string;
    width?: (forge: string) => number;
    pace?: (forge: string) => Pace;
    // True for an answer that says the forge is rate limited. The forge's lane
    // stops there, ahead of the snapshot that would say it (#6603).
    limited?: (answer: Answer) => boolean;
  },
): Promise<BulkResult<Item, Answer> | null> {
  if (holder.active()) return null;
  const run: BulkRun = { done: 0, total: items.length, sent: new Set() };
  holder.set(run);
  const forgeOf = options.forge ?? (() => '');
  const widthOf = options.width ?? forgeWidth;
  const paceOf = options.pace ?? (() => 'go' as Pace);
  // Forges that answered rate limited during this run.
  const limitedForges = new Set<string>();
  const answered = new Map<number, Answer>();
  const failures: { item: Item; error: unknown; at: number }[] = [];
  const held: { item: Item; at: number }[] = [];
  let skipped = 0;
  const step = () => {
    run.done++;
    options.changed();
  };
  options.changed();

  const lanes = new Map<string, number[]>();
  items.forEach((item, at) => {
    const forge = forgeOf(item);
    lanes.set(forge, [...(lanes.get(forge) ?? []), at]);
  });

  // How many requests a forge's lane may have in flight right now; none once
  // it says stop.
  const roomOn = (forge: string): number => {
    const pace = limitedForges.has(forge) ? 'stop' : paceOf(forge);
    if (pace === 'stop') return 0;
    return pace === 'one' ? 1 : Math.max(1, widthOf(forge));
  };
  const hold = (rows: number[]) => {
    for (const at of rows) {
      held.push({ item: items[at], at });
      step();
    }
  };
  // A throw is caught here so it can't end the run for the rest.
  const sendRow = (forge: string, at: number) => {
    const item = items[at];
    return Promise.resolve()
      .then(() => options.send(item))
      .then(
        (answer) => {
          answered.set(at, answer);
          if (options.limited?.(answer)) limitedForges.add(forge);
        },
        (error) => void failures.push({ item, error, at }),
      );
  };
  const runLane = (forge: string, rows: number[]) =>
    new Promise<void>((finish) => {
      let next = 0;
      let inFlight = 0;
      // Deals with the next row. False when the lane has to wait for an answer.
      const take = (): boolean => {
        const at = rows[next];
        if (run.sent.has(options.key(items[at]))) {
          next++;
          skipped++;
          step();
          return true;
        }
        const room = roomOn(forge);
        if (room === 0) {
          hold(rows.slice(next));
          next = rows.length;
          return true;
        }
        if (inFlight >= room) return false;
        next++;
        inFlight++;
        void sendRow(forge, at).finally(() => {
          inFlight--;
          step();
          pump();
        });
        return true;
      };
      const pump = () => {
        while (next < rows.length) if (!take()) break;
        if (inFlight === 0 && next >= rows.length) finish();
      };
      pump();
    });

  await Promise.all([...lanes].map(([forge, rows]) => runLane(forge, rows)));

  holder.set(null);
  const byRow = <T extends { at: number }>(list: T[]) =>
    list.sort((a, b) => a.at - b.at);
  return {
    total: run.total - skipped - held.length,
    answers: [...answered]
      .sort(([a], [b]) => a - b)
      .map(([at, answer]) => ({ item: items[at], answer })),
    failures: byRow(failures).map(({ item, error }) => ({ item, error })),
    held: byRow(held).map(({ item }) => item),
  };
}
