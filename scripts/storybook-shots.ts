// What the Storybook screenshot script shoots and how each shot is framed
// (#3872). It is kept apart from the browser code so it can be tested.

export type Size = { width: number; height: number };
export type Box = { x: number; y: number; width: number; height: number };

export type Variant = {
  name: 'desktop' | 'phone' | 'dark';
  viewport: Size;
  colorScheme: 'light' | 'dark';
  // Appended to the story ID. The desktop shot keeps the bare ID.
  suffix: string;
};

export const VARIANTS: Variant[] = [
  {
    name: 'desktop',
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light',
    suffix: '',
  },
  {
    name: 'phone',
    viewport: { width: 390, height: 844 },
    colorScheme: 'light',
    suffix: '--phone',
  },
  {
    name: 'dark',
    viewport: { width: 1280, height: 800 },
    colorScheme: 'dark',
    suffix: '--dark',
  },
];

// Space left around a cropped component, in CSS pixels.
export const MARGIN = 16;

export const shotName = (id: string, variant: Variant) =>
  `${id}${variant.suffix}.png`;

// What the page reported about a story: the box around everything it drew
// (null when it drew nothing), and whether an open dialog or fixed layer is
// on screen, whose backdrop belongs in the picture.
export type Measure = { box: Box | null; overlay: boolean };

export type Plan =
  { kind: 'blank' } | { kind: 'full' } | { kind: 'clip'; clip: Box };

export function planShot(measure: Measure, viewport: Size): Plan {
  if (measure.overlay) return { kind: 'full' };
  const { box } = measure;
  if (!box || box.width <= 0 || box.height <= 0) return { kind: 'blank' };
  const x = Math.max(0, box.x - MARGIN);
  const y = Math.max(0, box.y - MARGIN);
  const right = Math.min(viewport.width, box.x + box.width + MARGIN);
  const bottom = Math.min(viewport.height, box.y + box.height + MARGIN);
  return { kind: 'clip', clip: { x, y, width: right - x, height: bottom - y } };
}

// One shot to take: a story at one size.
export type ShotJob = { id: string; variant: Variant };

export const shotJobs = (
  ids: string[],
  variants: Variant[] = VARIANTS,
): ShotJob[] =>
  variants.flatMap((variant) => ids.map((id) => ({ id, variant })));

// `--variant=<name>` keeps one size, so CI can share the scan out between jobs.
export function variantsNamed(name: string | undefined): Variant[] {
  if (name === undefined) return VARIANTS;
  const found = VARIANTS.filter((v) => v.name === name);
  if (found.length === 0) {
    const known = VARIANTS.map((v) => v.name).join(', ');
    throw new Error(`no variant "${name}"; the variants are ${known}`);
  }
  return found;
}

// Browsers to run at once: one per core, and no more than the four a CI runner
// has, so a many-core workstation doesn't start dozens.
export const workerCount = (cores: number) => Math.min(4, Math.max(1, cores));

// Runs every item with `count` running at once, and answers in the items'
// order. `worker` is the slot an item runs in, which no other item holds
// meanwhile, so it can pick that slot's browser.
export async function inParallel<T, R>(
  items: T[],
  count: number,
  run: (item: T, worker: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  // Once one throws, the answer is lost, so no worker takes another.
  let thrown = false;
  await Promise.all(
    Array.from({ length: Math.min(count, items.length) }, async (_, worker) => {
      while (!thrown && next < items.length) {
        const index = next++;
        try {
          results[index] = await run(items[index] as T, worker);
        } catch (err) {
          thrown = true;
          throw err;
        }
      }
    }),
  );
  return results;
}

// The requests a page has open. Kept by request, not by URL: a URL asked for
// twice stays open until both have ended.
export function openRequests<R extends { url: () => string }>() {
  const open = new Set<R>();
  return {
    opened: (request: R) => void open.add(request),
    ended: (request: R) => void open.delete(request),
    pending: () => [...open].map((request) => request.url()),
  };
}

// What is known about a story that never finished (#5051). A page that couldn't
// be asked says why instead, and a page nothing was asked of has no state.
export type Stall = {
  page?:
    | {
        // Each render phase and the page's clock when it was first seen.
        phases: [string, number][];
        error: string | null;
        // Whether an animation frame still came.
        frame: boolean;
      }
    | { unanswered: string };
  pending: string[];
  messages: string[];
};

// The lines printed under a story's timeout, indented like the axe targets.
export function stallReport({ page, pending, messages }: Stall): string {
  const state = !page
    ? []
    : 'unanswered' in page
      ? [`the page did not answer: ${page.unanswered}`]
      : [
          `render phases: ${page.phases.map(([phase, at]) => `${phase} at ${at}ms`).join(', ') || 'none seen'}`,
          `story error: ${page.error ?? 'none'}`,
          `animation frames: ${page.frame ? 'running' : 'stopped'}`,
        ];
  return [
    ...state,
    `requests still open: ${pending.join(', ') || 'none'}`,
    `console: ${messages.join('\n      ') || 'nothing'}`,
  ]
    .map((line) => `    ${line}`)
    .join('\n');
}

// The longest one shot may take, whatever it is waiting for (#5072): a page
// whose script never yields doesn't return from a wait at that wait's own
// timeout. Well above the story's wait and the questions asked after it, so
// their fuller report still comes first.
export const LIMITS = { shotMs: 60_000, closeMs: 10_000 };

const LATE = Symbol('late');

// Answers LATE when `work` hasn't settled in time. The work is left running.
async function within<T>(
  work: Promise<T>,
  ms: number,
): Promise<T | typeof LATE> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof LATE>((resolve) => {
    timer = setTimeout(() => resolve(LATE), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

// What the script heard from a page, to print if its shot is given up.
export type Heard = Pick<Stall, 'pending' | 'messages'>;

export type Shooter<B, R> = {
  open: () => Promise<B>;
  close: (browser: B) => Promise<void>;
  // `listening` hands over how to ask what was heard from the page so far.
  shoot: (
    browser: B,
    job: ShotJob,
    listening: (heard: () => Heard) => void,
  ) => Promise<R>;
  // The result for a shot that has none of its own.
  failed: (why: string) => R;
};

// Sets up a browser just opened. One that can't be set up is closed here, since
// nothing else knows of it yet.
export async function withBrowser<B extends { close: () => Promise<void> }, T>(
  browser: B,
  closeMs: number,
  setUp: (browser: B) => Promise<T>,
): Promise<T> {
  try {
    return await setUp(browser);
  } catch (err) {
    await within(
      browser.close().catch(() => {}),
      closeMs,
    );
    throw err;
  }
}

// Runs the script, then exits. A browser that never closed would otherwise keep
// a good run's process waiting until the job's own time limit.
export async function runToExit(run: () => Promise<void>) {
  await run();
  process.exit(0);
}

// Takes the shots in `count` browsers, each shot within its limit. A shot that
// runs out of time takes its browser with it, since a spinning page may not
// close, and the next shot in that slot opens a new one.
export async function shootAll<B, R>(
  jobs: ShotJob[],
  count: number,
  limits: { shotMs: number; closeMs: number },
  { open, close, shoot, failed }: Shooter<B, R>,
): Promise<R[]> {
  const browsers = new Map<number, B>();
  let stopped = false;
  // A browser that won't close is left for the process's exit to end.
  const discard = async (slot: number) => {
    const browser = browsers.get(slot);
    if (browser === undefined) return;
    browsers.delete(slot);
    await within(
      close(browser).catch(() => {}),
      limits.closeMs,
    );
  };
  try {
    for (let slot = 0; slot < count; slot++) browsers.set(slot, await open());
    return await inParallel(jobs, count, async (job, slot) => {
      const name = `${job.id}${job.variant.suffix}`;
      let browser = browsers.get(slot);
      if (browser === undefined) {
        try {
          browser = await open();
        } catch (err) {
          return failed(
            `${name}: not shot, no browser opened: ${err instanceof Error ? err.message : err}`,
          );
        }
        browsers.set(slot, browser);
        // The others were closed while this one was opening.
        if (stopped) {
          await discard(slot);
          return failed(`${name}: not shot, the run had stopped`);
        }
      }
      let heard: () => Heard = () => ({ pending: [], messages: [] });
      const result = await within(
        shoot(browser, job, (ask) => {
          heard = ask;
        }),
        limits.shotMs,
      );
      if (result !== LATE) return result;
      const report = stallReport(heard());
      await discard(slot);
      return failed(
        `${name}: not done after ${limits.shotMs / 1000}s, so its browser was closed\n${report}`,
      );
    });
  } finally {
    stopped = true;
    await Promise.all([...browsers.keys()].map(discard));
  }
}
