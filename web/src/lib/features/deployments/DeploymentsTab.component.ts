import axe from 'axe-core';
import { beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import CommitHash from '#lib/ui/CommitHash.svelte';
import DeploymentsTab from './DeploymentsTab.svelte';
import {
  DEFAULT_DEPLOYMENT_FILTER,
  type DeploymentBranch,
  type DeploymentFilter,
} from './deployments.js';
import '../../../style.css';

// The words, order and filters are deployments.test.ts's and the sentences
// deployment-notes.test.ts's; this is the tab drawing them.

// Wide enough that the filters are on the page, not in the sheet.
beforeEach(() => page.viewport(1280, 800));

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

const dep = (over: Record<string, unknown> = {}) => ({
  sha: 'd98f3c2',
  fullSha: 'd98f3c2000000000000000000000000000000000',
  at: ago(35),
  actor: { login: 'sam-example' },
  ...over,
});

const branches: DeploymentBranch[] = [
  {
    forge: 'github',
    fullName: 'example-org/shop-api',
    url: 'https://example.com/example-org/shop-api',
    staleSince: null,
    environments: {
      total: 2,
      historyComplete: true,
      items: [
        {
          name: 'staging',
          behind: 0,
          live: dep(),
          finished: { ...dep(), state: 'success' },
        },
        {
          name: 'production',
          historyUrl: 'https://example.com/history',
          behind: 9,
          live: dep({
            tag: 'v2.4.1',
            address: 'https://api.shop.example',
          }),
          finished: {
            ...dep({
              tag: 'v2.5.0',
              at: ago(20),
              runUrl: 'https://example.com/run/7',
            }),
            state: 'failed',
          },
        },
      ],
    },
  },
];

const show = (
  props: {
    branches?: DeploymentBranch[] | null;
    failed?: boolean;
    saved?: Partial<DeploymentFilter>;
    onfilter?: (f: DeploymentFilter) => void;
    onretry?: () => void;
    onchecks?: () => void;
  } = {},
) =>
  render(DeploymentsTab, {
    branches: props.branches === undefined ? branches : props.branches,
    failed: props.failed ?? false,
    onretry: props.onretry ?? (() => {}),
    saved: { ...DEFAULT_DEPLOYMENT_FILTER, ...props.saved },
    onfilter: props.onfilter ?? (() => {}),
    forges: [{ forge: 'github' }],
    forgeKinds: [{ forge: 'github', deployments: true }],
    commitHash: CommitHash,
    onchecks: props.onchecks,
  });

const rows = () =>
  page.getByRole('list', { name: 'Environments' }).getByRole('listitem');

test('draws a row for each environment, the failed one first', async () => {
  show();
  await expect.element(rows().first()).toBeVisible();
  const first = rows().nth(0).element().textContent?.replace(/\s+/g, ' ');
  expect(first).toContain('example-org/shop-api');
  expect(first).toContain('production');
  expect(first).toContain('v2.5.0');
  expect(first).toContain('still on');
  expect(first).toContain('v2.4.1');
  expect(first).toContain('9 commits behind');
  expect(first).toContain('sam-example');
  expect(first).toContain('failed 20m ago');
  expect(first).toContain('Failed');
  expect(rows().nth(1).element().textContent).toContain('up to date');
  expect(document.querySelector('.result-count')?.textContent).toContain(
    'environments',
  );
});

test('links the address and the run', async () => {
  show();
  const address = page.getByRole('link', { name: /api\.shop\.example/ });
  await expect.element(address).toHaveAttribute('rel', 'noopener noreferrer');
  await expect.element(address).toHaveAttribute('target', '_blank');
  await expect
    .element(page.getByRole('link', { name: /^Open run/ }))
    .toHaveAttribute('href', 'https://example.com/run/7');
});

test('opens the forge where there is no run', async () => {
  show();
  await expect
    .element(page.getByRole('link', { name: /^Open on github/i }))
    .toHaveAttribute('href', 'https://example.com/example-org/shop-api');
});

// The pill's dialog links to the run, so the row leaves its own link out.
const made = (over: Record<string, unknown>): DeploymentBranch[] => [
  {
    ...branches[0]!,
    environments: {
      total: 1,
      historyComplete: true,
      items: [
        {
          name: 'production',
          behind: 0,
          live: dep(over),
          finished: { ...dep(over), state: 'success' },
        },
      ],
    },
  },
];
const runUrl = 'https://example.com/run/7';
const action = () => document.querySelector<HTMLAnchorElement>('.dep-act a');

test('drops Open run where the pill opens the run', async () => {
  show({ branches: made({ runId: 7, runUrl }), onchecks: () => {} });
  await expect.element(rows().first()).toBeVisible();
  expect(document.querySelector('.ci-slot button')).not.toBeNull();
  expect(action()).toBeNull();
});

test.each([
  ['the pill opens nothing', { runUrl }, () => {}, runUrl],
  ['nothing can open the dialog', { runId: 7, runUrl }, undefined, runUrl],
  [
    'the run has no address',
    { runId: 7 },
    () => {},
    'https://example.com/example-org/shop-api',
  ],
])('keeps the row’s link where %s', async (_, over, onchecks, href) => {
  show({ branches: made(over), onchecks });
  await expect.element(rows().first()).toBeVisible();
  expect(action()?.href).toBe(href);
});

test('offers only the statuses with rows, and filters by one', async () => {
  let saved: DeploymentFilter | undefined;
  show({ onfilter: (f) => (saved = f) });
  await expect
    .element(page.getByRole('radio', { name: /^Deployed/ }))
    .toBeVisible();
  await expect
    .element(page.getByRole('radio', { name: /^Running/ }))
    .not.toBeInTheDocument();
  await page.getByRole('radio', { name: /^Deployed/ }).click();
  expect(saved?.status).toBe('deployed');
  await expect.element(rows()).toHaveLength(1);
});

test('shows the status every row shares, not All', async () => {
  show({ saved: { environment: 'staging' } });
  await expect
    .element(page.getByRole('radio', { name: /^Deployed/ }))
    .toHaveAttribute('aria-checked', 'true');
  await expect
    .element(page.getByRole('radio', { name: 'All', exact: true }))
    .not.toBeInTheDocument();
});

test('says nothing matches, and clears back', async () => {
  show();
  await userEvent.type(
    page.getByRole('searchbox', {
      name: 'Search repos, environments, versions',
    }),
    'zzz',
  );
  await expect
    .element(page.getByText('No environments match these filters.').first())
    .toBeVisible();
});

test('keeps a saved repository that has no environments picked', async () => {
  show({ saved: { repo: 'github:example-org/gone' } });
  await expect
    .element(page.getByRole('combobox', { name: 'Repository' }))
    .toHaveValue('github:example-org/gone');
});

test('says the sort hides them, not the filters, and offers another', async () => {
  let saved: DeploymentFilter | undefined;
  show({
    branches: [
      {
        ...branches[0],
        environments: {
          total: 1,
          historyComplete: true,
          items: [{ name: 'demo', finished: { ...dep(), state: 'failed' } }],
        },
      },
    ],
    saved: { sort: 'behind' },
    onfilter: (f) => (saved = f),
  });
  await expect
    .element(page.getByText(/^“Most behind” lists only/).first())
    .toBeVisible();
  await expect
    .element(page.getByText('No environments match these filters.'))
    .not.toBeInTheDocument();
  await page.getByRole('button', { name: 'Sort by status' }).click();
  expect(saved?.sort).toBe('status');
  await expect.element(rows()).toHaveLength(1);
});

test('an environment’s name opens its history', async () => {
  const spy = vi
    .spyOn(window, 'fetch')
    .mockResolvedValue(
      new Response(
        JSON.stringify({ environment: 'production', more: false, items: [] }),
      ),
    );
  show();
  await page
    .getByRole('button', { name: /^production in example-org\/shop-api/ })
    .click();
  await expect
    .element(page.getByRole('dialog', { name: 'Deployments to production' }))
    .toBeVisible();
  expect(spy).toHaveBeenCalledWith(
    '/api/v1/environments/deployments?forge=github&fullName=example-org%2Fshop-api&environment=production',
  );
  await userEvent.keyboard('{Escape}');
  spy.mockRestore();
});

const staging = () => [
  {
    ...branches[0],
    environments: {
      total: 1,
      historyComplete: true,
      items: branches[0]!.environments!.items.slice(0, 1),
    },
  },
];

async function openProduction() {
  const spy = vi
    .spyOn(window, 'fetch')
    .mockResolvedValue(
      new Response(
        JSON.stringify({ environment: 'production', more: false, items: [] }),
      ),
    );
  const screen = await show();
  await page
    .getByRole('button', { name: /^production in example-org\/shop-api/ })
    .click();
  const history = page.getByRole('dialog', {
    name: 'Deployments to production',
  });
  await expect
    .element(history.getByText('No deployments of production yet.'))
    .toBeVisible();
  return { spy, screen, history };
}

test('a server push leaves the open history alone', async () => {
  const { spy, screen, history } = await openProduction();
  await screen.rerender({ branches: structuredClone(branches) });
  await expect.element(history).toBeVisible();
  expect(spy).toHaveBeenCalledTimes(1);
  await userEvent.keyboard('{Escape}');
  spy.mockRestore();
});

test('closing after its row has gone keeps focus on the tab', async () => {
  const { spy, screen, history } = await openProduction();
  await screen.rerender({ branches: staging() });
  await expect.element(history).toBeVisible();
  await userEvent.keyboard('{Escape}');
  await expect.element(history).not.toBeInTheDocument();
  await expect
    .element(
      page.getByRole('button', { name: /^staging in example-org\/shop-api/ }),
    )
    .toHaveFocus();
  spy.mockRestore();
});

test('shows a skeleton while loading', async () => {
  const screen = await show({ branches: null });
  await expect
    .element(page.getByText('Loading deployments'))
    .toBeInTheDocument();
  expect(screen.container.querySelector('[aria-busy="true"]')).not.toBeNull();
});

test('offers a retry when the read fails', async () => {
  let tries = 0;
  show({ branches: null, failed: true, onretry: () => (tries += 1) });
  await expect
    .element(page.getByText('Couldn’t load deployments.'))
    .toBeVisible();
  await page.getByRole('button', { name: 'Retry' }).click();
  expect(tries).toBe(1);
});

test('says where deployments come from when there are none', async () => {
  show({ branches: [] });
  await expect.element(page.getByText(/^No deployments yet/)).toBeVisible();
});

test('links Settings when permission is refused', async () => {
  show({
    branches: [
      ...branches,
      {
        forge: 'github',
        fullName: 'example-org/shop-admin',
        url: 'https://example.com/a',
        staleSince: null,
        environmentsError: 'forbidden',
      },
    ],
  });
  await expect
    .element(page.getByRole('link', { name: 'Settings' }))
    .toHaveAttribute('href', '/settings.html#connections');
});

test('has no accessibility violations', async () => {
  const screen = await show();
  await expect.element(rows().first()).toBeVisible();
  const found = await axe.run(screen.container, {
    rules: { region: { enabled: false } },
  });
  expect(found.violations).toEqual([]);
});

// What a pointer at the middle of `el` would press.
const pressed = (el: Element) => {
  el.scrollIntoView({ block: 'center' });
  const box = el.getBoundingClientRect();
  return document.elementFromPoint(
    box.left + box.width / 2,
    box.top + box.height / 2,
  );
};
const showOpenable = async (run: object = { runId: 7, runUrl }) => {
  await show({
    branches: made({
      ...run,
      tag: 'v2.5.0',
      address: 'https://api.shop.example',
    }),
    onchecks: () => {},
  });
  await expect.element(rows().first()).toBeVisible();
  const row = document.querySelector<HTMLElement>('li.mb-row')!;
  const name = row.querySelector<HTMLButtonElement>('.dep-env')!;
  return { row, name };
};

test.each([390, 768, 1280])(
  'a press on an empty part of a row is a press on its name, %ipx',
  async (width) => {
    await page.viewport(width, 800);
    const { row, name } = await showOpenable();

    for (const part of ['.ref-chip', '.dep-actor', '.dep-avatar']) {
      expect(pressed(row.querySelector(part)!), part).toBe(name);
    }
    expect(row.hasAttribute('tabindex')).toBe(false);
  },
);

test.each(
  [390, 768, 1280].flatMap((width) => [
    {
      width,
      has: 'a run',
      run: { runId: 7, runUrl },
      parts: ['.mb-repo', '.dep-address', '.ci-slot button', '.when-tip-host'],
    },
    // With no run id the pill opens nothing, so the row keeps its link.
    {
      width,
      has: 'a row link',
      run: { runUrl },
      parts: ['.mb-repo', '.dep-address', '.when-tip-host', '.dep-act a'],
    },
  ]),
)(
  'a row’s other controls keep their own press, $has, $width px',
  async ({ width, run, parts }) => {
    await page.viewport(width, 800);
    const { row } = await showOpenable(run);

    for (const part of parts) {
      const control = row.querySelector(part);
      expect(control, part).not.toBeNull();
      expect(control!.contains(pressed(control!)), part).toBe(true);
    }
  },
);

test('a click away from the name opens history, and focus returns to the name', async () => {
  const spy = vi
    .spyOn(window, 'fetch')
    .mockResolvedValue(
      new Response(
        JSON.stringify({ environment: 'production', more: false, items: [] }),
      ),
    );
  await show();
  const row = rows().first();
  await expect.element(row).toBeVisible();
  const box = row.element().getBoundingClientRect();
  await row.click({ position: { x: box.width / 2, y: box.height - 4 } });
  const history = page.getByRole('dialog', {
    name: 'Deployments to production',
  });
  await expect.element(history).toBeVisible();
  await userEvent.keyboard('{Escape}');
  await expect.element(history).not.toBeInTheDocument();
  expect(document.activeElement?.className).toContain('dep-env');
  spy.mockRestore();
});

test.each([
  ['a drag across a row does not open its history', 40, false],
  ['a press that barely moves opens it', 3, true],
])('%s', async (_, moved, opens) => {
  const spy = vi
    .spyOn(window, 'fetch')
    .mockImplementation(
      async () =>
        new Response(
          JSON.stringify({ environment: 'production', more: false, items: [] }),
        ),
    );
  await show();
  await expect.element(rows().first()).toBeVisible();
  const name = document.querySelector<HTMLButtonElement>('.dep-env')!;
  const at = (type: string, clientX: number) =>
    name.dispatchEvent(
      new MouseEvent(type, { bubbles: true, clientX, detail: 1 }),
    );

  at('pointerdown', 0);
  at('click', moved);
  await new Promise((r) => setTimeout(r, 100));

  expect(document.querySelector('dialog[open]') !== null).toBe(opens);
  spy.mockRestore();
});
