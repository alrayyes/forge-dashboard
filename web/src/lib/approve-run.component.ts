import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mockFeed } from '../../.storybook/mock-feed';
import { CONFIRM_GUARD_MS } from './data/confirm-arm';
import type { Check } from './data/pipeline-checks';
import { dialogAxe } from './dialogs/dialog-axe';
import { PipelineDialog } from './dialogs/index.js';

// "Approve run" in the pipeline checks dialog: a confirm step pinned to the
// head commit, one button per held run, "Approve all" for two or more, and the
// server's own words when it refuses (#8762). The dialog is the real one over a
// stubbed job list and a stubbed approve call.

const dialog = () =>
  document.getElementById('pipeline-dialog') as HTMLDialogElement;
const axeFor = dialogAxe(dialog);
const text = () => (dialog().textContent ?? '').replace(/\s+/g, ' ');
const live = () =>
  dialog().querySelector('.pipeline-live-status')?.textContent ?? '';
const buttons = () => [
  ...dialog().querySelectorAll<HTMLButtonElement>('.pipeline-approve button'),
];
const names = () => buttons().map((b) => b.textContent?.trim());
// Only the clock is faked, so a "Yes" can be pressed past the guard that
// ignores the tail of a double-click.
const waitOutGuard = () => vi.setSystemTime(Date.now() + CONFIRM_GUARD_MS);
const click = (name: string) => {
  if (name.startsWith('Yes')) waitOutGuard();
  return page.getByRole('button', { name, exact: true }).click();
};
const focused = () => document.activeElement?.textContent?.trim() ?? '';

const SHA = '3f9c2abd0e1f4a5b6c7d8e9f0a1b2c3d4e5f6a7b';
const held = (runId: number, runName: string): Check =>
  ({
    name: runName,
    status: 'completed',
    conclusion: 'action_required',
    url: `https://example.com/r/${runId}`,
    runId,
    runName,
    approvable: true,
    headSha: SHA,
    headOwner: 'contributor',
  }) as Check;

const RUN_PAGE = 'https://example.com/actions/runs/3';
const deployJob = (jobId: number, name: string): Check => ({
  ...held(3, 'Release'),
  name,
  status: 'waiting',
  conclusion: undefined,
  jobId,
  url: `${RUN_PAGE}/job/${jobId}`,
});
const DEPLOY = [deployJob(31, 'staging'), deployJob(32, 'production')];

const ONE = [held(1, 'CI')];
const TWO = [held(1, 'CI'), held(2, 'Preview')];

type Reply = { status: number; body?: unknown };
const MOVED: Reply = {
  status: 409,
  body: {
    code: 'head_moved',
    message: 'The head moved. Nothing was approved.',
  },
};
const BROKEN: Reply = {
  status: 502,
  body: { code: 'upstream', message: 'GitHub did not answer.' },
};
const LIMITED: Reply = {
  status: 429,
  body: { code: 'rate_limited', message: 'GitHub is rate limiting.' },
};

let restore: () => void = () => {};
let posted: {
  fullName: string;
  number: number;
  runId: number;
  expectedHeadSha: string;
}[] = [];
let reads = 0;
let repo = 0;
let feed: ReturnType<typeof mockFeed>;
// Closes the dialog and opens it on a pull request again, the one it was on
// unless another is named.
let reopen: (other?: string) => Promise<void>;
// Pushes a new list of checks to the pull request the dialog is on.
let push: (checks: Check[]) => void;

function gate() {
  let release = () => {};
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { hold, release };
}

async function open(
  checks: Check[],
  { replies = [], hold }: { replies?: Reply[]; hold?: Promise<unknown> } = {},
  offer: { number?: number; branch?: string } = { number: 421 },
) {
  repo++;
  posted = [];
  reads = 0;
  const fullName = `demo-org/storefront-${repo}`;
  const answers = [...replies];
  const answer = { status: 204 } as Reply;
  let list = checks;
  feed = mockFeed(() => {
    reads++;
    return { checks: list };
  }, [
    {
      match: /\/api\/v1\/checks\/approve-run/,
      get status() {
        return answer.status;
      },
      get body() {
        return answer.body;
      },
      until: hold,
      onCall: (body) => {
        posted.push(JSON.parse(body));
        const next = answers.shift() ?? { status: 204 };
        answer.status = next.status;
        answer.body = next.body;
      },
    },
    { match: /\/api\/v1\/pull-requests\/checks/, status: 404 },
  ]);
  restore = feed;
  const screen = await render(PipelineDialog);
  const subjectOf = (name: string) =>
    ({
      kind: 'pull_request',
      forge: 'github',
      fullName: name,
      number: 421,
    }) as const;
  const show = (name: string) =>
    screen.component.open({
      subtitle: `${name}#421`,
      subject: subjectOf(name),
      repo: { forge: 'github', fullName: name },
      emptyText: 'none',
      errorText: "Couldn't load the checks",
      branch: offer.branch,
      forgeName: 'GitHub',
      approve: {
        forge: 'github',
        fullName: name,
        number: offer.number,
        repoUrl: `https://example.com/${name}`,
        base: offer.number ? 'release' : undefined,
      },
    });
  show(fullName);
  reopen = async (other = fullName) => {
    // The dialog forgets its target on the close event, which comes a task later.
    const shut = new Promise((done) =>
      dialog().addEventListener('close', done, { once: true }),
    );
    dialog().close();
    await shut;
    show(other);
    await expect
      .poll(() => dialog().querySelectorAll('.pipeline-check').length)
      .toBe(list.length);
  };
  push = (next) => {
    list = next;
    feed.send(subjectOf(fullName), { checks: next });
  };
  await expect
    .poll(() => dialog().querySelectorAll('.pipeline-check').length)
    .toBe(checks.length);
  // The buttons' module is fetched once a held run shows, so they come late.
  await expect.poll(() => buttons().length).toBeGreaterThan(0);
  return fullName;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  axeFor.reset();
  dialog()?.close();
  restore();
});

test('one held run has one button and no Approve all', async () => {
  await open(ONE);

  expect(names()).toEqual(['Approve run: CI']);
});

test('two held runs get Approve all above their own buttons, at phone width', async () => {
  await page.viewport(390, 700);
  await open(TWO);

  expect(names()).toEqual([
    'Approve all 2 runs',
    'Approve run: CI',
    'Approve run: Preview',
  ]);
  expect(dialog().scrollWidth).toBeLessThanOrEqual(dialog().clientWidth);
  expect(await axeFor.clean(), 'axe').toEqual([]);
  expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
});

test('asks first, naming the run, the commit and the changes, and Not now sends nothing', async () => {
  const fullName = await open(TWO);

  await click('Approve run: CI');

  await expect.poll(focused).toBe('Yes, approve run');
  expect(text()).toContain('Approve CI?');
  expect(text()).toContain(
    'It runs the code from this pull request at 3f9c2ab',
  );
  expect(text()).toContain('above all in the workflow files');
  await expect
    .element(page.getByRole('link', { name: /See the changes/ }))
    .toHaveAttribute(
      'href',
      `https://example.com/${fullName}/compare/release...contributor:${SHA}`,
    );
  expect(names()).toEqual(['Yes, approve run', 'Not now']);
  expect(await axeFor.clean(), 'axe').toEqual([]);
  expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
});

test('Not now returns to the button that asked', async () => {
  await open(TWO);
  await click('Approve run: Preview');

  await click('Not now');

  await expect.poll(focused).toBe('Approve run: Preview');
  expect(posted).toEqual([]);
});

test('on a branch the question names it and links to the commit', async () => {
  const fullName = await open(ONE, {}, { branch: 'main' });

  await click('Approve run: CI');

  expect(text()).toContain('It runs the code on main at 3f9c2ab');
  await expect
    .element(page.getByRole('link', { name: /See the changes/ }))
    .toHaveAttribute('href', `https://example.com/${fullName}/commit/${SHA}`);
});

test('sends the run once, pinned to the commit shown, and says it was approved', async () => {
  let release = () => {};
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fullName = await open(TWO, { hold });
  await click('Approve run: CI');
  const before = reads;

  const yes = buttons()[0];
  waitOutGuard();
  yes.click();
  yes.click();

  await expect.poll(focused).toBe('Approving CI…');
  expect(names()).toEqual(['Approve run: Preview']);
  release();
  await expect
    .poll(focused)
    .toBe('CI was approved. Waiting for GitHub to start it.');
  expect(posted).toEqual([
    {
      forge: 'github',
      fullName,
      number: 421,
      runId: 1,
      expectedHeadSha: SHA,
    },
  ]);
  await expect.poll(live).toContain('CI was approved');
  await expect.poll(() => reads).toBeGreaterThan(before);
});

test('Approve all approves each run in turn', async () => {
  await open(TWO);
  await click('Approve all 2 runs');
  expect(text()).toContain('Approve 2 runs: CI and Preview?');
  expect(text()).toContain('They run the code from this pull request');

  await click('Yes, approve 2 runs');

  await expect.poll(() => posted.map((p) => p.runId)).toEqual([1, 2]);
  await expect.poll(text).toContain('Preview was approved.');
  expect(names()).toEqual([]);
});

test('a refusal shows the server reason and keeps the button', async () => {
  await open(ONE, { replies: [MOVED] });
  await click('Approve run: CI');

  await click('Yes, approve run');

  await expect
    .poll(focused)
    .toBe("Couldn't approve CI: The head moved. Nothing was approved.");
  expect(names()).toEqual(['Approve run: CI']);
  expect(await axeFor.clean(), 'axe').toEqual([]);
  expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
});

test.each([
  ['a moved head', MOVED],
  ['a rate limit', LIMITED],
])('%s stops Approve all and says what was not sent', async (_, reply) => {
  await open(TWO, { replies: [reply] });
  await click('Approve all 2 runs');

  await click('Yes, approve 2 runs');

  await expect.poll(text).toContain("Preview wasn't sent.");
  expect(posted.map((p) => p.runId)).toEqual([1]);
});

test('another failure does not stop Approve all', async () => {
  await open(TWO, { replies: [BROKEN] });
  await click('Approve all 2 runs');

  await click('Yes, approve 2 runs');

  await expect.poll(text).toContain('Preview was approved.');
  expect(text()).toContain("Couldn't approve CI: GitHub did not answer.");
});

test('a waiting deployment asks about every environment and links to the run', async () => {
  await open(DEPLOY);
  expect(names()).toEqual(['Approve run: Release']);

  await click('Approve run: Release');

  expect(text()).toContain(
    "Approve Release? It deploys to every environment that's waiting for you.",
  );
  expect(text()).not.toContain('workflow files');
  await expect
    .element(page.getByRole('link', { name: /See which on GitHub/ }))
    .toHaveAttribute('href', RUN_PAGE);
  expect(await axeFor.clean(), 'axe').toEqual([]);
});

test('a deployment is never part of Approve all', async () => {
  await open([...TWO, ...DEPLOY]);
  expect(names()).toEqual([
    'Approve all 2 runs',
    'Approve run: CI',
    'Approve run: Preview',
    'Approve run: Release',
  ]);
  await click('Approve all 2 runs');

  await click('Yes, approve 2 runs');

  await expect.poll(() => posted.map((p) => p.runId)).toEqual([1, 2]);
  await expect.poll(names).toEqual(['Approve run: Release']);
});

test('one held run beside a deployment has no Approve all', async () => {
  await open([...ONE, ...DEPLOY]);

  expect(names()).toEqual(['Approve run: CI', 'Approve run: Release']);
});

test('the tail of a double-click does not say yes', async () => {
  await open(ONE);
  await click('Approve run: CI');

  buttons()[0].click();

  expect(names()).toEqual(['Yes, approve run', 'Not now']);
  expect(posted).toEqual([]);
});

test('closing mid-way through Approve all keeps the pull request that was asked', async () => {
  const { hold, release } = gate();
  const fullName = await open(TWO, { hold });
  await click('Approve all 2 runs');
  await click('Yes, approve 2 runs');
  await expect.poll(() => posted.length).toBe(1);

  await reopen(`${fullName}-other`);
  release();

  await expect.poll(() => posted.length).toBe(2);
  expect(posted.map((p) => [p.fullName, p.number, p.runId])).toEqual([
    [fullName, 421, 1],
    [fullName, 421, 2],
  ]);
});

test.each([
  ['became a deployment', deployJob(31, 'staging')],
  [
    'moved to another commit',
    { ...held(3, 'Release'), headSha: 'b'.repeat(40) },
  ],
])('a question about a run that %s is dropped', async (_, changed) => {
  await open([held(3, 'Release')]);
  await click('Approve run: Release');
  await expect.poll(focused).toBe('Yes, approve run');

  push([changed]);

  await expect.poll(names).toEqual(['Approve run: Release']);
  expect(text()).toContain(
    'Release changed while you were asked, so nothing was approved.',
  );
  await expect.poll(live).toContain('Release changed');
  expect(posted).toEqual([]);
});

test('Approve all leaves out a run that became a deployment while it was sending', async () => {
  const { hold, release } = gate();
  await open(TWO, { hold });
  await click('Approve all 2 runs');
  await click('Yes, approve 2 runs');
  await expect.poll(() => posted.length).toBe(1);

  push([TWO[0], { ...deployJob(31, 'staging'), runId: 2, runName: 'Preview' }]);
  await expect.poll(text).toContain('staging');
  release();

  await expect.poll(text).toContain('CI was approved.');
  await expect.poll(names).toEqual(['Approve run: Preview']);
  expect(posted.map((p) => p.runId)).toEqual([1]);
});

test('the next deployment gate of an approved run gets its own button', async () => {
  await open([deployJob(31, 'staging')]);
  await click('Approve run: Release');
  await click('Yes, approve run');
  await expect.poll(text).toContain('Release was approved.');
  expect(names()).toEqual([]);

  push([deployJob(32, 'production')]);

  await expect.poll(names).toEqual(['Approve run: Release']);
  expect(text()).not.toContain('Release was approved.');
});

test('reopening while an approval is on its way does not offer it again', async () => {
  const { hold, release } = gate();
  await open(ONE, { hold });
  await click('Approve run: CI');
  await click('Yes, approve run');
  await expect.poll(() => posted.length).toBe(1);

  await reopen();

  await expect.poll(text).toContain('Approving CI…');
  expect(names()).toEqual([]);
  release();
  await expect.poll(text).toContain('CI was approved.');
  expect(names()).toEqual([]);
  expect(posted).toHaveLength(1);
});

test('a refusal is not still there when the dialog opens again', async () => {
  await open(ONE, { replies: [MOVED] });
  await click('Approve run: CI');
  await click('Yes, approve run');
  await expect.poll(text).toContain("Couldn't approve CI");

  await reopen();

  await expect.poll(names).toEqual(['Approve run: CI']);
  expect(text()).not.toContain("Couldn't approve CI");
});
