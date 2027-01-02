import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mockFeed } from '../../../.storybook/mock-feed';
import type { MockRoute } from '../../../.storybook/mock-fetch';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../data/forges';
import { dialogAxe } from './dialog-axe';
import PipelineDialog, { type PipelineTarget } from './PipelineDialog.svelte';

// Running a workflow by hand from the pipeline checks dialog. The server is
// stubbed; the dialog and the form are the real ones.

const target: PipelineTarget = {
  subtitle: 'example/app · main',
  subject: { kind: 'main_branch', forge: 'alpha', fullName: 'example/app' },
  repo: { forge: 'alpha', fullName: 'example/app' },
  emptyText: 'No jobs.',
  errorText: "Couldn't load",
  forgeName: 'Alpha',
  runRef: 'main',
};

const deploy = {
  file: 'deploy.yml',
  name: 'Deploy',
  url: 'https://alpha.example/example/app/actions/workflows/deploy.yml',
  inputs: [
    {
      name: 'environment',
      description: 'Where to deploy',
      type: 'choice',
      required: true,
      options: ['staging', 'production'],
    },
    { name: 'date', type: 'string', required: true },
    { name: 'note', type: 'string', required: false },
    { name: 'dry_run', type: 'boolean', required: false, default: 'true' },
  ],
};
const nightly = {
  file: 'nightly.yml',
  name: 'Nightly backup',
  url: 'https://alpha.example/example/app/actions/workflows/nightly.yml',
  inputs: [],
};

const list = (workflows: unknown[], canRun = true): MockRoute => ({
  match: /\/api\/v1\/workflows\?/,
  body: { workflows, canRun },
});
const RUN = /\/api\/v1\/workflows\/run$/;
const accepted = (sent: string[]): MockRoute => ({
  match: RUN,
  status: 204,
  onCall: (body) => sent.push(body),
});

let restore: () => void = () => {};
const dialog = () =>
  document.getElementById('pipeline-dialog') as HTMLDialogElement;
const axeFor = dialogAxe(dialog);

beforeEach(() => {
  document.documentElement.setAttribute('data-theme', 'light');
  registerForgeCapabilities([]);
});

afterEach(() => {
  restore();
  axeFor.reset();
  resetForgeCapabilities();
  document.querySelector('dialog')?.close();
});

async function open(
  routes: MockRoute[],
  over: Partial<PipelineTarget> = {},
  width = 1280,
) {
  restore = mockFeed(() => ({ checks: [] }), routes);
  await page.viewport(width, 800);
  const screen = await render(PipelineDialog);
  screen.component.open({ ...target, ...over });
  await expect.element(page.getByText('No jobs.')).toBeVisible();
  return screen;
}

const runButton = () => page.getByRole('button', { name: 'Run a workflow' });
const submit = () => page.getByRole('button', { name: 'Run workflow' });
const branch = () => page.getByRole('textbox', { name: 'Branch or tag' });

async function openForm(routes: MockRoute[], over = {}, width = 1280) {
  await open(routes, over, width);
  await runButton().click();
  await expect.element(branch()).toBeVisible();
}

for (const [name, route] of [
  ['the connection may not start runs', list([deploy], false)],
  ['no workflow can be run by hand', list([])],
  [
    'the dashboard does not track the repository',
    { match: /\/api\/v1\/workflows\?/, status: 404, body: { error: 'no' } },
  ],
] as const) {
  test(`offers no button when ${name}`, async () => {
    let asked = false;
    await open([{ ...route, onCall: () => (asked = true) }]);
    await expect.poll(() => asked).toBe(true);
    await expect.element(runButton()).not.toBeInTheDocument();
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
  });
}

test('says a failed read of the workflows and reads again', async () => {
  const answer: MockRoute = {
    match: /\/api\/v1\/workflows\?/,
    status: 502,
    body: { error: 'x', code: 'forge_error', message: 'Alpha timed out.' },
  };
  let reads = 0;
  // Fails the first read, then answers.
  answer.onCall = () => {
    if (++reads < 2) return;
    answer.status = 200;
    answer.body = { workflows: [deploy], canRun: true };
  };
  await open([answer]);
  await expect
    .element(
      page.getByText(
        "Couldn't read this repository's workflows. Alpha timed out.",
      ),
    )
    .toBeVisible();
  // Nobody asked for this read, so it doesn't interrupt as an alert.
  await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect.element(runButton()).toBeVisible();
});

test('asks for what the workflow declares, on the branch', async () => {
  await openForm([list([deploy, nightly])]);
  await expect
    .element(page.getByRole('heading', { name: 'Run a workflow' }))
    .toBeVisible();
  await expect.element(branch()).toHaveValue('main');
  await expect
    .element(page.getByRole('combobox', { name: 'Workflow' }))
    .toHaveValue('deploy.yml');
  await expect
    .element(page.getByRole('heading', { name: 'What Deploy asks for' }))
    .toBeVisible();
  const env = page.getByRole('combobox', { name: 'environment' });
  await expect.element(env).toHaveAttribute('aria-required', 'true');
  await expect.element(env).toHaveValue('');
  await expect.element(env).toHaveAccessibleDescription('Where to deploy');
  await expect
    .element(page.getByRole('checkbox', { name: 'dry_run' }))
    .toBeChecked();
  await expect
    .element(page.getByRole('textbox', { name: 'note (optional)' }))
    .toBeVisible();
  await expect
    .element(page.getByRole('link', { name: /Open Deploy on Alpha/ }))
    .toHaveAttribute('href', deploy.url);
  expect(await axeFor.clean()).toEqual([]);
  expect(await axeFor.contrastClean()).toEqual([]);
});

test('shows a lone workflow as text', async () => {
  await openForm([list([nightly])]);
  await expect
    .element(page.getByText('Nightly backup', { exact: true }))
    .toBeVisible();
  await expect.element(page.getByRole('combobox')).not.toBeInTheDocument();
  await expect
    .element(page.getByRole('textbox', { name: 'Branch or tag' }))
    .toHaveFocus();
  await expect
    .element(page.getByText('Nightly backup asks for nothing else'))
    .toBeVisible();
});

test('starts nothing while a required input is empty', async () => {
  const sent: string[] = [];
  await openForm([list([deploy]), accepted(sent)]);
  await submit().click();
  const env = page.getByRole('combobox', { name: 'environment' });
  await expect.element(env).toHaveAttribute('aria-invalid', 'true');
  await expect.element(env).toHaveFocus();
  await expect
    .element(page.getByText('Choose a value for environment'))
    .toBeVisible();
  await expect.element(page.getByText('Enter a value for date')).toBeVisible();
  expect(sent).toEqual([]);
  expect(await axeFor.clean()).toEqual([]);
});

test('starts the run and says it was asked for', async () => {
  const sent: string[] = [];
  await openForm([list([deploy]), accepted(sent)]);
  await page
    .getByRole('combobox', { name: 'environment' })
    .selectOptions('staging');
  await page.getByRole('textbox', { name: 'date' }).fill('today');
  await submit().click();
  await expect
    .element(
      page.getByText(
        'Asked Alpha to run Deploy on main. It shows here once it starts.',
      ),
    )
    .toBeVisible();
  await expect
    .element(page.getByText(/may not show it/))
    .not.toBeInTheDocument();
  await expect.element(runButton()).toHaveFocus();
  expect(JSON.parse(sent[0] ?? '{}')).toEqual({
    forge: 'alpha',
    fullName: 'example/app',
    workflow: 'deploy.yml',
    ref: 'main',
    inputs: { environment: 'staging', date: 'today', dry_run: 'true' },
  });
});

test('says the board may not show a run on another branch', async () => {
  await openForm([list([nightly]), accepted([])]);
  await branch().fill('v2');
  await submit().click();
  await expect
    .element(
      page.getByText(
        'This board may not show it, because it runs on another branch or tag.',
      ),
    )
    .toBeVisible();
});

test('reads the inputs again when the branch changes', async () => {
  const asked: string[] = [];
  const older: MockRoute = {
    match: /\/api\/v1\/workflows\?.*ref=old/,
    body: { workflows: [nightly], canRun: true },
    onCall: () => asked.push('old'),
  };
  await openForm([older, list([deploy])]);
  await branch().fill('old');
  await userEvent.tab();
  await expect
    .element(page.getByText('Nightly backup asks for nothing else'))
    .toBeVisible();
  expect(asked).toEqual(['old']);
});

test('says when the branch has nothing to run', async () => {
  const sent: string[] = [];
  await openForm([
    {
      match: /\/api\/v1\/workflows\?.*ref=gone/,
      body: { workflows: [], canRun: true },
    },
    list([nightly]),
    accepted(sent),
  ]);
  await branch().fill('gone');
  await submit().click();
  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent(
      'No workflow on gone can be run by hand. The branch or tag may not exist.',
    );
  expect(sent).toEqual([]);
});

test("puts the forge's own refusal after its name", async () => {
  await openForm([
    list([nightly]),
    {
      match: RUN,
      status: 409,
      body: {
        error: 'x',
        code: 'forge_refused',
        message: 'No ref found for: relase',
      },
    },
  ]);
  await submit().click();
  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent('Alpha refused: No ref found for: relase');
  await expect.element(submit()).not.toHaveAttribute('aria-disabled', 'true');
  // The message sits over the buttons, and both start at the left edge.
  const alert = page.getByRole('alert').element().getBoundingClientRect();
  const button = submit().element().getBoundingClientRect();
  expect(alert.bottom).toBeLessThanOrEqual(button.top);
  expect(button.left).toBeCloseTo(alert.left, 0);
});

test("shows the server's own message as it is", async () => {
  await openForm([
    list([nightly]),
    {
      match: RUN,
      status: 429,
      body: { error: 'x', code: 'rate_limited', message: 'Try again later.' },
    },
  ]);
  await submit().click();
  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent('Try again later.');
  await expect.element(page.getByText(/refused:/)).not.toBeInTheDocument();
});

test('puts a rejected field beside it', async () => {
  await openForm([
    list([nightly]),
    {
      match: RUN,
      status: 400,
      body: { error: 'ref must name a branch or tag', field: 'ref' },
    },
  ]);
  await submit().click();
  await expect.element(branch()).toHaveAttribute('aria-invalid', 'true');
  await expect
    .element(branch())
    .toHaveAccessibleDescription('ref must name a branch or tag');
});

test('is busy while starting and ignores a second press', async () => {
  let release: () => void = () => {};
  const sent: string[] = [];
  await openForm([
    list([nightly]),
    {
      match: RUN,
      status: 502,
      body: { error: 'x', code: 'forge_error', message: 'Timed out.' },
      onCall: (body) => sent.push(body),
      until: new Promise<void>((r) => {
        release = r;
      }),
    },
  ]);
  await submit().click();
  const starting = page.getByRole('button', { name: 'Starting…' });
  await expect.element(starting).toHaveAttribute('aria-disabled', 'true');
  await starting.click({ force: true });
  release();
  await expect.element(page.getByRole('alert')).toHaveTextContent('Timed out.');
  expect(sent).toHaveLength(1);
});

test('asks for a branch when none is known', async () => {
  const sent: string[] = [];
  await openForm([list([nightly]), accepted(sent)], { runRef: undefined });
  await expect.element(branch()).toHaveValue('');
  await submit().click();
  await expect.element(page.getByText('Enter a branch or tag')).toBeVisible();
  expect(sent).toEqual([]);
});

test('Cancel goes back to the checks', async () => {
  await openForm([list([nightly])]);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect.element(page.getByText('No jobs.')).toBeVisible();
  await expect.element(runButton()).toHaveFocus();
});

// Lets whatever a released answer sets off run.
const settle = () => new Promise((r) => setTimeout(r, 100));

function held(route: MockRoute) {
  let release: () => void = () => {};
  const until = new Promise<void>((r) => {
    release = r;
  });
  return { route: { ...route, until }, release: () => release() };
}

for (const press of ['Cancel', 'Close']) {
  test(`${press} while the branch is read starts nothing`, async () => {
    const sent: string[] = [];
    const asked: string[] = [];
    const slow = held({
      match: /\/api\/v1\/workflows\?.*ref=old/,
      body: { workflows: [nightly], canRun: true },
      onCall: () => asked.push('old'),
    });
    await openForm([slow.route, list([nightly]), accepted(sent)]);
    await branch().fill('old');
    await submit().click();
    await expect.poll(() => asked).toEqual(['old']);
    await page.getByRole('button', { name: press, exact: true }).click();
    slow.release();
    await settle();
    expect(sent).toEqual([]);
  });
}

test('keeps a late answer off the next dialog', async () => {
  const sent: string[] = [];
  const slow = held(accepted(sent));
  const screen = await open([list([nightly]), slow.route]);
  await runButton().click();
  await submit().click();
  await expect.poll(() => sent).toHaveLength(1);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  screen.component.open({
    ...target,
    subtitle: 'example/other · main',
    repo: { forge: 'alpha', fullName: 'example/other' },
  });
  await expect.element(runButton()).toBeVisible();
  slow.release();
  await settle();
  await expect.element(page.getByText(/Asked Alpha/)).not.toBeInTheDocument();
});

test('keeps inputs named ref and workflow apart from its own fields', async () => {
  const named = {
    ...nightly,
    inputs: [
      { name: 'ref', type: 'string', required: true },
      { name: 'workflow', type: 'string', required: true },
    ],
  };
  await openForm([list([named, deploy]), accepted([])]);
  await submit().click();
  const input = page.getByRole('textbox', { name: 'ref', exact: true });
  await expect
    .element(input)
    .toHaveAccessibleDescription('Enter a value for ref');
  await expect.element(branch()).not.toHaveAttribute('aria-invalid');
  await expect
    .element(page.getByRole('combobox', { name: 'Workflow' }))
    .not.toHaveAttribute('aria-invalid');
  await branch().fill('');
  await submit().click();
  await expect
    .element(branch())
    .toHaveAccessibleDescription('Enter a branch or tag');
  await expect
    .element(input)
    .toHaveAccessibleDescription('Enter a value for ref');
  await input.fill('x');
  await expect
    .element(branch())
    .toHaveAccessibleDescription('Enter a branch or tag');
});

for (const width of [390, 768, 1280]) {
  test(`fits ${width} pixels`, async () => {
    await openForm([list([deploy, nightly])], {}, width);
    expect(dialog().scrollWidth).toBeLessThanOrEqual(dialog().clientWidth);
    const box = submit().element().getBoundingClientRect();
    expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(box.height).toBeGreaterThanOrEqual(width < 761 ? 44 : 24);
  });
}

test('Escape over the form closes the dialog, not the hidden cancel list', async () => {
  restore = mockFeed(
    () => ({
      checks: [
        {
          name: 'lint',
          status: 'in_progress',
          url: 'https://alpha.example/r/1',
          jobId: 1,
          runId: 7,
          runName: 'ci',
        },
      ],
    }),
    [list([deploy])],
  );
  const screen = await render(PipelineDialog);
  screen.component.open({
    ...target,
    cancel: { forge: 'alpha', fullName: 'example/app', allowed: () => true },
  });
  await page.getByRole('button', { name: 'Cancel run…' }).click();
  await runButton().click();
  await expect.element(branch()).toBeVisible();

  await userEvent.keyboard('{Escape}');

  await expect.poll(() => dialog().open).toBe(false);
});
