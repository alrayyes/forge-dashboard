// Measures the longest task on the measured pages against the large made-up
// board, at normal CPU speed and at 4x slowdown, and fails when one is over
// its limit in limits.ts. Build the web app first:
//
//   bun run build:web && bun run test:perf
//
// PERF_RATES=1x measures one speed only. The results are also written to
// perf-board-results.json, and to the job summary on GitHub Actions.
//
// The pages are the production build, served from web/build. Every API answer
// comes from board.ts, so nothing real is read.

import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Browser, chromium, type Page } from 'playwright';
import { bodies, MILESTONE_SEARCH, SIZES } from './board';
import {
  judge,
  LIMITS,
  type Limit,
  type Measurement,
  RATES,
  type Rate,
  scaled,
} from './limits';
import { ROOT, serve } from './server';

const PHONE = { width: 390, height: 844 };
// A step is over once the main thread has gone this long without real work.
// Longer than any pause a search box might add before it updates.
const QUIET_MS = 1000;
// Real work is a task longer than this, times the slowdown. A page may tick
// over every second in shorter tasks without ever falling silent.
const TICK_MS = 150;
const STEP_TIMEOUT_MS = 180_000;

type Timed = Window & {
  perfTasks: { start: number; ms: number }[];
  perfMark: number;
};

// Every task over 50 ms, as the browser reports it.
function watchLongTasks() {
  const w = window as unknown as Timed;
  w.perfTasks = [];
  w.perfMark = 0;
  new PerformanceObserver((list) => {
    for (const e of list.getEntries())
      w.perfTasks.push({ start: e.startTime, ms: e.duration });
  }).observe({ type: 'longtask', buffered: true });
}

const mark = (page: Page) =>
  page.evaluate(() => {
    (window as unknown as Timed).perfMark = performance.now();
  });

// Waits until the page has been quiet, then answers the longest task since the
// last mark.
const longest = (page: Page, tick: number) =>
  page.evaluate(
    async ({ tick, quiet, timeout }) => {
      const w = window as unknown as Timed;
      const from = performance.now();
      for (;;) {
        await new Promise((r) => setTimeout(r, 100));
        const work = w.perfTasks.filter((t) => t.ms > tick);
        const busy = Math.max(from, ...work.map((t) => t.start + t.ms));
        if (performance.now() - busy > quiet) break;
        if (performance.now() - from > timeout)
          throw new Error('the page never went quiet');
      }
      const since = w.perfTasks.filter((t) => t.start + t.ms > w.perfMark);
      return Math.round(Math.max(0, ...since.map((t) => t.ms)));
    },
    { tick, quiet: QUIET_MS, timeout: STEP_TIMEOUT_MS },
  );

type Record_ = (step: string, page: Page) => Promise<void>;

// Real key presses, one at a time, so each letter costs what it costs a
// person. The page must answer: a search that changes nothing measured
// nothing.
async function search(
  page: Page,
  box: string,
  term: string,
  answered: () => Promise<unknown>,
) {
  // On a phone some pages keep the search box behind the Filters button.
  if (!(await page.locator(box).filter({ visible: true }).count()))
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
  const input = page.locator(box).filter({ visible: true }).first();
  await input.focus();
  await mark(page);
  for (const key of term) await page.keyboard.press(key);
  await answered();
}

const shows = (page: Page, text: string) =>
  page
    .locator('main')
    .getByText(text)
    .filter({ visible: true })
    .first()
    .waitFor();

// The backlog count Insights shows for a tab, or its absence once a search
// has narrowed it.
const openNow = (page: Page, count: number, shown = true) =>
  page.waitForFunction(
    ({ count, shown }) =>
      new RegExp(`Open now\\s+${count}\\b`).test(
        // biome-ignore lint/performance/useDomNodeTextContent: only what is on screen counts
        document.querySelector('main')?.innerText ?? '',
      ) === shown,
    { count, shown },
    { timeout: STEP_TIMEOUT_MS },
  );

type List = {
  name: string;
  url: string;
  row: string;
  term?: string;
  found?: string;
  box?: string;
};

// `found` is a row no page shows before the search for it.
const LISTS: List[] = [
  {
    name: 'issues',
    url: '/issues',
    row: 'Example issue',
    term: '4321',
    found: 'Example issue 4321 ',
  },
  {
    name: 'pull requests',
    url: '/pull-requests',
    row: 'Example change',
    term: '1234',
    found: 'Example change 1234 ',
  },
  {
    name: 'milestones',
    url: '/milestones',
    row: 'Example milestone',
    term: MILESTONE_SEARCH,
    found: `Example milestone ${MILESTONE_SEARCH} `,
    box: 'main input[type=search]',
  },
  { name: 'branches', url: '/', row: 'demo-org/example-' },
  { name: 'bots', url: '/bots', row: 'Example change' },
  { name: 'releases', url: '/releases', row: 'Example change' },
];

async function insights(page: Page, url: string, record: Record_) {
  const closed = ['issues', 'pull-requests'].map((kind) =>
    page.waitForResponse((r) =>
      r.url().endsWith(`/api/v1/${kind}/closed/compact`),
    ),
  );
  await page.goto(`${url}/insights`);
  await Promise.all(closed.map(async (r) => (await r).finished()));
  await record('insights: open', page);
  await openNow(page, SIZES.openIssues);
  for (const [step, name, count] of [
    ['insights: to Pull requests', 'Pull requests', SIZES.openPulls],
    ['insights: back to Issues', 'Issues', SIZES.openIssues],
    ['insights: to Pull requests again', 'Pull requests', SIZES.openPulls],
  ] as const) {
    const tab = page.getByRole('tab', { name });
    await mark(page);
    await tab.click();
    await page
      .getByRole('tab', { name, selected: true })
      .waitFor({ timeout: STEP_TIMEOUT_MS });
    await openNow(page, count);
    await record(step, page);
  }
  // The first letter asks for the closed titles, so the step isn't over until
  // they're in.
  const titled = ['issues', 'pull-requests'].map((kind) =>
    page.waitForResponse((r) =>
      r.url().endsWith(`/api/v1/${kind}/closed/compact?titles=true`),
    ),
  );
  await search(page, '#insights-title-filter', '1234', async () => {
    await openNow(page, SIZES.openPulls, false);
    await Promise.all(titled.map(async (r) => (await r).finished()));
  });
  await record('insights: search', page);
}

async function measure(
  browser: Browser,
  url: string,
  rate: Rate,
  results: Measurement[],
) {
  const record: Record_ = async (step, page) => {
    const ms = await longest(page, TICK_MS * Number.parseInt(rate, 10));
    console.log(`${rate}  ${step}: ${ms} ms`);
    results.push({ step, rate, ms });
  };
  // Each page starts afresh in a browser context of its own, so one page's
  // work isn't measured as the next one's, and a search typed on one page
  // isn't remembered on the next. A page that fails is reported and the rest
  // still run; its steps then count as not measured.
  const visit = async (name: string, run: (page: Page) => Promise<void>) => {
    const context = await browser.newContext({
      viewport: PHONE,
      hasTouch: true,
    });
    context.setDefaultTimeout(STEP_TIMEOUT_MS);
    await context.addInitScript(watchLongTasks);
    try {
      const page = await context.newPage();
      const session = await context.newCDPSession(page);
      await session.send('Emulation.setCPUThrottlingRate', {
        rate: Number.parseInt(rate, 10),
      });
      await run(page);
    } catch (error) {
      console.error(`${rate}  ${name} could not be measured:`, error);
    } finally {
      await context.close();
    }
  };
  await visit('insights', (page) => insights(page, url, record));
  for (const list of LISTS) {
    await visit(list.name, async (page) => {
      await page.goto(`${url}${list.url}`);
      await shows(page, list.row);
      await record(`${list.name}: open`, page);
      const { term, found } = list;
      if (!term || !found) return;
      await search(page, list.box ?? '#title-filter', term, () =>
        shows(page, found),
      );
      await record(`${list.name}: search`, page);
    });
  }
}

function report(
  results: Measurement[],
  limits: Record<string, Limit>,
  rates: readonly Rate[],
) {
  const cell = (step: string, rate: Rate) => {
    const found = results.find((m) => m.step === step && m.rate === rate);
    return found ? `${found.ms}` : '';
  };
  return [
    '| Step | 1x (ms) | limit | 4x (ms) | limit |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...Object.entries(limits).map(
      ([step, limit]) =>
        `| ${step} | ${cell(step, '1x')} | ${limit['1x']} | ${cell(step, '4x')} | ${limit['4x']} |`,
    ),
    '',
    `Speeds measured: ${rates.join(', ')}. Longest task per step.`,
  ].join('\n');
}

async function main() {
  if (!existsSync(path.join(ROOT, 'index.html')))
    throw new Error('web/build is missing: run `bun run build:web` first');
  const rates = RATES.filter((r) =>
    (process.env.PERF_RATES ?? RATES.join(',')).split(',').includes(r),
  );
  if (rates.length === 0)
    throw new Error(`PERF_RATES names none of ${RATES.join(', ')}`);
  const limits = scaled(LIMITS, process.env.PERF_LIMIT_SCALE);
  const { server, url } = await serve(bodies());
  const browser = await chromium.launch();
  const results: Measurement[] = [];
  try {
    for (const rate of rates) await measure(browser, url, rate, results);
  } finally {
    await browser.close();
    server.close();
  }

  const { failures, overTarget } = judge(results, limits, rates);
  // What to lower is judged against the limits as written, not the scaled ones.
  const { canLower } = judge(results, LIMITS, rates);
  const sections = [
    report(results, limits, rates),
    ...[
      ['Failures', failures],
      ['Over the target, within the limit', overTarget],
      ['Limits that can come down', canLower],
    ]
      .filter(([, lines]) => lines.length > 0)
      .map(
        ([title, lines]) =>
          `**${title}**\n\n${(lines as string[]).map((l) => `- ${l}`).join('\n')}`,
      ),
  ].join('\n\n');
  console.log(`\n${sections}`);
  writeFileSync('perf-board-results.json', JSON.stringify(results, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${sections}\n`);
  if (failures.length > 0) process.exitCode = 1;
}

await main();
