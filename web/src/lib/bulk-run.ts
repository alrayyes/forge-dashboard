// A bulk run's progress, and the rows asked for since it began, by the run or
// by hand, so the run asks for none of them again (#5134).
export type BulkRun = { done: number; total: number; sent: Set<string> };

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

// One after another, so a forge sees a steady trickle and not a burst. Rows
// asked for since the run began are skipped and left out of the total. The run
// is cleared before this returns. Null when a run is already going.
export async function runBulk<Item, Answer>(
  holder: BulkRunHolder,
  items: Item[],
  options: {
    key: (item: Item) => string;
    send: (item: Item) => Promise<Answer>;
    // Called as the run starts and after each row, with the run in place.
    changed: () => void;
  },
): Promise<{
  total: number;
  answers: { item: Item; answer: Answer }[];
} | null> {
  if (holder.active()) return null;
  const run: BulkRun = { done: 0, total: items.length, sent: new Set() };
  holder.set(run);
  const answers: { item: Item; answer: Answer }[] = [];
  let skipped = 0;
  options.changed();
  for (const item of items) {
    if (run.sent.has(options.key(item))) skipped++;
    else answers.push({ item, answer: await options.send(item) });
    run.done++;
    options.changed();
  }
  holder.set(null);
  return { total: run.total - skipped, answers };
}
