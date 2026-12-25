import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { leaveSignIn } from '#lib/data/sign-in.js';
import {
  rememberAppCreation,
  takeAppCreation,
} from '#lib/features/connections/index.js';
import Setup from '../routes/setup/+page.svelte';

// The real one would take the test frame away.
vi.mock('#lib/data/sign-in.js', async (original) => ({
  ...(await original<typeof import('#lib/data/sign-in.js')>()),
  leaveSignIn: vi.fn(),
}));

// The first-login "Set up your board" page (#4026) over stand-in answers from
// GET /api/v1/setup, with the app's styles: each state's words and controls,
// the failure banners, the Forgejo form, and the page at phone width, in both
// colour schemes and at large text. Moved from tests/first-login-setup.spec.ts
// (#5931); what stays there needs navigation, the clipboard or the real server.

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const SCHEMES = ['light', 'dark'] as const;
const WIDTHS = [390, 768, 1280];

// The same facts tests/fixtures.ts calls linkedSetupFacts.
const linked = {
  refreshed: true,
  github: {
    configured: true,
    installUrl: 'https://github.com/apps/demo/installations/new',
    authorized: true,
    account: 'octo-demo',
    installations: [
      { id: 1, accountLogin: 'octo-demo', saved: true, suspended: false },
    ] as object[],
    installationsUnavailable: false,
    repositoryCount: 3,
  },
  forgejo: {
    redirectUri:
      'https://board.example.com/api/v1/connections/forgejo/callback',
    scopes: ['write:repository', 'write:issue', 'read:user'],
    instanceUrl: '',
    clientId: '',
    linked: false,
    account: '',
    repositoryCount: 0,
    reachable: true,
    registered: false as boolean,
    choices: null as { instanceUrl: string } | null,
  },
};
type Facts = typeof linked & { holding?: boolean };
type Forge = 'github' | 'forgejo';

const base: Facts = {
  ...linked,
  github: {
    ...linked.github,
    authorized: false,
    account: '',
    installations: [],
    repositoryCount: 0,
  },
};
const installApp: Facts = {
  ...base,
  github: { ...base.github, authorized: true, account: 'octo-demo' },
};
const noRepositories: Facts = {
  ...linked,
  github: { ...linked.github, repositoryCount: 0 },
};
const noApp: Facts = {
  ...base,
  github: { ...base.github, configured: false },
};
// A board with no owner, seen by the browser holding its setup (#8479).
const holding: Facts = {
  ...base,
  holding: true,
  refreshed: false,
  github: { ...noApp.github },
};
const holdingAfterReset: Facts = {
  ...holding,
  forgejo: {
    ...holding.forgejo,
    instanceUrl: 'https://git.example.com',
    clientId: 'demo-client',
    registered: true,
  },
};
// The holder of a GitHub setup, with an App entered or saved before.
const holdingWithApp: Facts = {
  ...holding,
  github: { ...holding.github, configured: true },
};
// Which forge the board's setup is held for, as registration-status names it.
const heldFor: Record<string, Forge> = {
  'holding GitHub setup': 'github',
  'holding GitHub setup, app saved': 'github',
};
const states: Record<string, Facts> = {
  'holding GitHub setup': holding,
  'holding GitHub setup, app saved': holdingWithApp,
  'holding setup': holding,
  'holding setup after a reset': holdingAfterReset,
  'no app yet': noApp,
  'nothing linked': base,
  'install the app': installApp,
  'ready to continue': linked,
  'no repositories visible': noRepositories,
};

// What GET /api/v1/connections/github/app says, the app card's own answer: the
// saved app when the setup facts say one is configured, else none.
const savedApp = {
  active: true,
  appId: 42,
  clientId: 'Iv1.demo',
  slug: 'demo-forge-board',
  name: 'demo-forge-board',
  owner: 'octo-demo',
  settingsUrl: 'https://github.com/apps/demo-forge-board',
  missingPermissions: null,
  webhook: 'unmanaged',
  installations: [],
};
const appStatus = (app: object | null, over = {}) => ({
  app,
  canSave: true,
  savedUnreadable: false,
  publicAddress: true,
  urls: {
    homepage: 'https://board.example.com',
    callback: 'https://board.example.com/api/v1/connections/github/callback',
    setup: 'https://board.example.com/setup',
  },
  ...over,
});
let manifestAnswer: () => Response = () => json({ error: 'not stubbed' }, 500);
let appBody: unknown = null;
let appWrites: { method: string; body: unknown }[] = [];
let appPut: () => Response = () =>
  json({ status: appStatus(savedApp), signInRemoved: false, revoked: null });

const realFetch = window.fetch;
const styles: HTMLStyleElement[] = [];
let answer: () => Response | Promise<Response> = () => json(base);
let forgejoAnswer: () => Response | Promise<Response> = () =>
  json({ error: 'not stubbed' }, 404);
let reads = 0;
let unstubbed: string[] = [];
let session: { signedInWith?: string } = {};
let released = 0;
let releaseStatus = 204;
let held: Forge = 'forgejo';
let statusAnswer: () => Response = () =>
  json({
    open: true,
    reset: false,
    setupCodeRequired: false,
    holding: held,
  });
let githubStarts = 0;
let githubAnswer: () => Response = () => json({ error: 'not stubbed' }, 404);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function stubAuth(path: string, init?: RequestInit) {
  if (path === '/api/v1/auth/registration-status') return statusAnswer();
  if (path === '/api/v1/auth/session')
    return json({ username: 'owner', ...session });
  if (path !== '/api/v1/auth/setup-hold' || init?.method !== 'DELETE') return;
  released++;
  return new Response(null, { status: releaseStatus });
}

// Starting a sign-in at a forge.
function stubLink(path: string, init?: RequestInit) {
  if (init?.method !== 'POST') return;
  if (path === '/api/v1/connections/forgejo') return forgejoAnswer();
  if (path !== '/api/v1/connections/github') return;
  githubStarts++;
  return githubAnswer();
}

function stub(input: RequestInfo | URL, init?: RequestInit) {
  const path = new URL(String(input), window.location.origin).pathname;
  if (path === '/api/version') return Promise.resolve(json({ version: 'dev' }));
  const auth = stubAuth(path, init);
  if (auth) return Promise.resolve(auth);
  if (path === '/api/v1/setup') {
    reads++;
    return Promise.resolve(answer());
  }
  if (path === '/api/v1/connections/github/app') {
    const method = init?.method ?? 'GET';
    if (method === 'GET') return Promise.resolve(json(appBody));
    appWrites.push({ method, body: JSON.parse(String(init?.body ?? 'null')) });
    return Promise.resolve(method === 'PUT' ? appPut() : json({}, 500));
  }
  if (path === '/api/v1/connections/github/app/manifest') {
    appWrites.push({
      method: 'POST',
      body: JSON.parse(String(init?.body ?? 'null')),
    });
    return Promise.resolve(manifestAnswer());
  }
  const link = stubLink(path, init);
  if (link) return Promise.resolve(link);
  unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
  return Promise.resolve(json({ error: 'not stubbed' }, 404));
}

async function scheme(value: 'light' | 'dark') {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value }],
  });
  expect(matchMedia('(prefers-color-scheme: dark)').matches).toBe(
    value === 'dark',
  );
}

async function open(
  facts: Facts | null,
  query = '',
  width = 1280,
  app?: object | null,
  appOver: object = {},
) {
  if (facts) answer = () => json(facts);
  const configured = (facts ?? ((await (await answer()).json()) as Facts))
    .github.configured;
  appBody = appStatus(
    app === undefined ? (configured ? savedApp : null) : app,
    appOver,
  );
  await page.viewport(width, 900);
  window.fetch = stub as typeof fetch;
  history.replaceState(
    history.state,
    '',
    `${window.location.pathname}${query}`,
  );
  const screen = await render(Setup);
  await expect.element(heading).toBeVisible();
  // The facts have been read once the loading line is gone.
  await expect.poll(() => document.body.textContent).not.toContain('Loading…');
  return screen;
}

afterEach(async () => {
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
  reads = 0;
  session = {};
  released = 0;
  releaseStatus = 204;
  held = 'forgejo';
  statusAnswer = () =>
    json({
      open: true,
      reset: false,
      setupCodeRequired: false,
      holding: held,
    });
  githubStarts = 0;
  githubAnswer = () => json({ error: 'not stubbed' }, 404);
  vi.mocked(leaveSignIn).mockClear();
  appWrites = [];
  manifestAnswer = () => json({ error: 'not stubbed' }, 500);
  appPut = () =>
    json({ status: appStatus(savedApp), signInRemoved: false, revoked: null });
  sessionStorage.clear();
  answer = () => json(base);
  forgejoAnswer = () => json({ error: 'not stubbed' }, 404);
  window.fetch = realFetch;
  for (const style of styles.splice(0)) style.remove();
  history.replaceState(history.state, '', window.location.pathname);
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
});

const heading = page.getByRole('heading', {
  level: 1,
  name: 'Set up your board',
});
const button = (name: string | RegExp) => page.getByRole('button', { name });
const alert = () => page.getByRole('alert');
// Substring match, like the e2e's getByText.
const escapeRe = (words: string) =>
  words.replace(/[.*+?^${}()|[\]\\]/g, (ch) => '\\' + ch);
// Substring match, like the e2e's getByText.
const text = (words: string | RegExp) =>
  page.getByText(
    typeof words === 'string'
      ? new RegExp(escapeRe(words).replaceAll(' ', '\\s+'))
      : words,
  );
const attr = (locator: { element(): Element }, name: string) =>
  locator.element().getAttribute(name);

const violations = async () =>
  (await axe.run(document, { runOnly: WCAG })).violations.map(
    (v) =>
      `${v.id}: ${v.help} ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
  );

// The step you are on is state, so its number is a tint, never the solid
// accent the page's primary button takes (#6851).
for (const colour of SCHEMES) {
  test(`the current step's number is a tint, ${colour}`, async () => {
    await scheme(colour);
    await open(base);
    const num = document.querySelector(
      '.step[data-state="current"] .step-num',
    ) as HTMLElement;
    const probe = document.body.appendChild(document.createElement('span'));
    probe.style.color = 'var(--accent)';
    const accent = getComputedStyle(probe).color;
    probe.remove();
    expect(getComputedStyle(num).backgroundColor).not.toBe(accent);
    await cdp().send('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value: 'active' }],
    });
    expect(getComputedStyle(num).outlineStyle).toBe('solid');
  });
}

for (const [name, facts] of Object.entries(states)) {
  for (const width of WIDTHS) {
    for (const colour of SCHEMES) {
      test(`${name} at ${width}px, ${colour}`, async () => {
        await scheme(colour);
        held = heldFor[name] ?? 'forgejo';
        await open(facts, '', width);
        await expect
          .element(
            document.querySelector('[aria-current="step"]') as HTMLElement,
          )
          .toBeVisible();
        expect(
          document.documentElement.scrollWidth >
            document.documentElement.clientWidth,
        ).toBe(false);
        expect(await violations()).toEqual([]);
      });
    }
  }
}

test('nothing linked: Skip for now goes to the board and says either can wait', async () => {
  await open(base);
  const skip = page.getByRole('link', { name: 'Skip for now' });
  await expect.element(skip).toBeVisible();
  expect(attr(skip, 'href')).toBe('/');
  await expect
    .element(text('You can connect either one later in Settings.'))
    .toBeVisible();
  expect(document.querySelector('.setup-foot')?.textContent).not.toContain(
    'Continue',
  );
  await expect.element(button('Link GitHub')).toBeVisible();
});

test('linked, not installed: the account row and the install link', async () => {
  await open(installApp);
  expect(document.querySelector('.install-row strong')?.textContent).toBe(
    'octo-demo',
  );
  await expect.element(text('Not installed')).toBeVisible();
  const install = page.getByRole('link', {
    name: 'Install on GitHub (opens in a new tab)',
  });
  expect(attr(install, 'href')).toBe(`${linked.github.installUrl}?state=setup`);
  expect(attr(install, 'target')).toBe('_blank');
  expect(attr(install, 'rel')).toMatch(/noopener/);
  await expect.element(button('Check again')).toBeVisible();
});

const NOTHING = 'The board has nothing to read yet';
const forgejoLinked = {
  ...installApp,
  forgejo: { ...installApp.forgejo, linked: true, account: 'octo-demo' },
};

test('step 2 says it links an account, and that signing in with it is off', async () => {
  await open(base);
  await expect
    .element(page.getByRole('heading', { name: 'Link your GitHub account' }))
    .toBeVisible();
  expect(stepText(2)).toContain(
    'Signing in to the board with GitHub is optional: it stays off until you allow it in Account.',
  );
  const forgejo = document.querySelectorAll('.setup-card')[1];
  const words = forgejo.textContent?.replace(/\s+/g, ' ');
  expect(words).toContain('Link your Forgejo account');
  expect(words).toContain(
    'the board reads your repositories with this account. Signing in to the board with it is optional',
  );
});

test('a finished link reads Linked as the account, on both forges', async () => {
  await open(forgejoLinked);
  const done = () =>
    [...document.querySelectorAll('.step p')]
      .map((p) => p.textContent?.replace(/\s+/g, ' ').trim() ?? '')
      .filter((words) => words.startsWith('Linked as'));
  await expect
    .poll(done)
    .toEqual([
      'Linked as octo-demo.',
      'Linked as octo-demo. The board reads your Forgejo repositories with this account.',
    ]);
});

test('linked, not installed: the install step warns there is nothing to read', async () => {
  await open(installApp);
  await expect
    .element(page.getByRole('group', { name: NOTHING }))
    .toBeVisible();
  expect(await violations()).toEqual([]);
});

test('a linked Forgejo gives the board something to read, so no warning', async () => {
  await open(forgejoLinked);
  await expect.element(text('Not installed')).toBeVisible();
  expect(document.body.textContent).not.toContain(NOTHING);
});

test('a suspended installation says so and does not count (#5316)', async () => {
  const facts = {
    ...installApp,
    github: {
      ...installApp.github,
      installations: [
        { id: 100, accountLogin: 'octo-demo', saved: true, suspended: true },
      ],
    },
  };
  for (const colour of SCHEMES) {
    await scheme(colour);
    const screen = await open(facts, '', 390);
    expect(
      document.querySelector('.install-row')?.textContent?.replace(/\s+/g, ' '),
    ).toMatch(/octo-demo Suspended/);
    await expect
      .element(text('The board does not read a suspended installation.'))
      .toBeVisible();
    await expect
      .element(page.getByRole('link', { name: 'Skip for now' }))
      .toBeVisible();
    expect(await violations()).toEqual([]);
    screen.unmount();
  }
});

test('unreadable installations: said, with Check again and no row as connected (#5316)', async () => {
  await open({
    ...installApp,
    github: {
      ...installApp.github,
      installationsUnavailable: true,
      installations: [
        { id: 100, accountLogin: 'octo-demo', saved: true, suspended: false },
        { id: 101, accountLogin: '', saved: true, suspended: true },
      ],
    },
  });
  expect(document.querySelectorAll('.install-row')).toHaveLength(1);
  expect(document.querySelector('.install-row')?.textContent).toMatch(
    /^\s*Installation 101\s+Suspended when last checked\s*$/,
  );
  await expect
    .element(text('Your installations could not be read from GitHub'))
    .toBeVisible();
  await expect.element(button('Check again').first()).toBeVisible();
  expect(await violations()).toEqual([]);
});

test('no repositories: says so and offers Check again', async () => {
  await open(noRepositories);
  await expect.element(text('No repositories yet')).toBeVisible();
  await expect.element(button('Check again').first()).toBeVisible();
  // The warning is announced, and the way to fix it opens GitHub in a new tab.
  expect(alert().element().textContent).toContain(
    'The app can see none of them yet',
  );
  const manage = page.getByRole('link', {
    name: 'Manage access on GitHub (opens in a new tab)',
  });
  expect(attr(manage, 'target')).toBe('_blank');
  expect(attr(manage, 'rel')).toMatch(/noopener/);
});

test('a failed attempt names the cause, an unknown code gets the fallback', async () => {
  let screen = await open(base, '?error=access_denied');
  await expect
    .element(alert().filter({ hasText: 'cancelled or denied' }))
    .toBeVisible();
  screen.unmount();
  screen = await open(base, '?error=something_new');
  await expect
    .poll(() => alert().element().textContent)
    .toContain('nothing was saved');
});

// The app card says these in step 1, in the words Settings uses (#5343).
test('a failed app creation is worded in step 1, once, never as the fallback, and passes axe', async () => {
  for (const [code, words] of [
    ['app_creation_failed', /GitHub did not create the app/],
    ['apply_failed', /could not switch to it at once/],
    ['app_save_failed', /GitHub created the app but the board could not save/],
  ] as const) {
    for (const width of WIDTHS) {
      const screen = await open(noApp, `?error=${code}`, width);
      await expect.poll(() => alert().elements()).toHaveLength(1);
      expect(alert().element().textContent).toMatch(words);
      const step = alert().element().closest('li.step');
      expect(step?.querySelector('.step-num')?.textContent).toBe('1');
      expect(page.getByText('Something went wrong').elements()).toHaveLength(0);
      // The create form is right below, ready to start again.
      await expect.element(button('Create a GitHub App')).toBeVisible();
      expect(await violations()).toEqual([]);
      screen.unmount();
    }
  }
});

test('an expired creation link tells the owner to start again, in the page banner', async () => {
  await open(noApp, '?error=app_invalid_state');
  await expect
    .poll(() => alert().element().textContent)
    .toMatch(/Start again with Create a GitHub App/);
  expect(alert().element().closest('li.step')).toBeNull();
  expect(page.getByText('Something went wrong').elements()).toHaveLength(0);
  expect(await violations()).toEqual([]);
});

test('installations_unavailable goes once Check again reads them', async () => {
  let unavailable = true;
  answer = () =>
    json({
      ...installApp,
      github: { ...installApp.github, installationsUnavailable: unavailable },
    });
  await open(null, '?error=installations_unavailable');
  await expect
    .poll(() =>
      alert()
        .elements()
        .map((e) => e.textContent)
        .join(),
    )
    .toContain('could not be read from GitHub');
  unavailable = false;
  await userEvent.click(button('Check again').first());
  await expect.poll(() => alert().elements()).toHaveLength(0);
});

test('installations_unavailable stays while what is listed is not saved', async () => {
  let unavailable = true;
  answer = () =>
    json({
      ...installApp,
      github: {
        ...installApp.github,
        installations: unavailable
          ? []
          : [
              {
                id: 100,
                accountLogin: 'octo-demo',
                saved: false,
                suspended: false,
              },
            ],
        installationsUnavailable: unavailable,
      },
    });
  await open(null, '?error=installations_unavailable');
  await expect
    .poll(() =>
      alert()
        .elements()
        .map((e) => e.textContent)
        .join(),
    )
    .toContain('could not be read from GitHub');
  unavailable = false;
  const before = reads;
  await userEvent.click(button('Check again').first());
  await expect.poll(() => reads).toBe(before + 1);
  // The new read is on the page once its unsaved row is drawn.
  await expect
    .poll(() => document.querySelector('.install-row'))
    .not.toBeNull();
  expect(alert().element().textContent).toContain(
    'could not be read from GitHub',
  );
});

test('a pending organization request shows as waiting', async () => {
  await open(installApp, '?install=requested');
  await expect.element(text('Waiting for owner approval')).toBeVisible();
  // The waiting row has its own Check again, named for the row.
  await expect.element(button('Check again for An organization')).toBeVisible();
});

// The redirect names no account, so the page can only say that one is waiting
// and what to do about it (#4585).
test('a request from an owner with an install says what to do, until Check again finds the new one', async () => {
  const own = {
    id: 100,
    accountLogin: 'octo-demo',
    saved: true,
    suspended: false,
  };
  let installations = [own];
  answer = () =>
    json({ ...linked, github: { ...linked.github, installations } });
  await open(null, '?install=requested');
  const notice = text('After an owner approves it, press Check again.');
  await expect.element(notice).toBeVisible();
  // Temporary: a reload no longer carries the request.
  expect(window.location.search).toBe('');
  expect(await violations()).toEqual([]);

  installations = [own, { ...own, id: 101, accountLogin: 'octo-org' }];
  await userEvent.click(button('Check again for An organization'));
  await expect.element(text('octo-org')).toBeVisible();
  await expect.element(notice).not.toBeInTheDocument();
  await expect
    .element(text('Waiting for owner approval'))
    .not.toBeInTheDocument();
  // The button that was pressed is gone, so focus must not fall to the body.
  const install = page.getByRole('heading', { name: 'Install the app' });
  await expect.poll(() => document.activeElement).toBe(install.element());
});

test('Forgejo: static guidance, no pasted token anywhere', async () => {
  await open(base);
  await expect.element(text(linked.forgejo.redirectUri)).toBeVisible();
  await expect.element(text('Confidential client')).toBeVisible();
  // What the page lists is what the server's sign-in asks for, as it states.
  await expect.element(text('Permissions requested')).toBeVisible();
  await expect.element(text(linked.forgejo.scopes.join(' '))).toBeVisible();
  await expect.element(page.getByLabelText('Instance address')).toBeVisible();
  await expect.element(page.getByLabelText('Client ID')).toBeVisible();
  expect(document.querySelectorAll('input[type="password"]')).toHaveLength(0);
  expect(page.getByLabelText(/token/i).elements()).toHaveLength(0);
});

test('Forgejo: the link to create the app appears once the address is valid and says it opens a new tab', async () => {
  await open(base);
  const create = page.getByRole('link', {
    name: 'Create the app on your Forgejo (opens in a new tab)',
  });
  expect(create.elements()).toHaveLength(0);
  await userEvent.fill(
    page.getByLabelText('Instance address'),
    'https://git.example.com',
  );
  await expect
    .poll(() => attr(create, 'href'))
    .toBe('https://git.example.com/user/settings/applications');
  expect(attr(create, 'target')).toBe('_blank');
  expect(attr(create, 'rel')).toMatch(/noopener/);
});

async function submitForgejo() {
  await userEvent.fill(
    page.getByLabelText('Instance address'),
    'https://git.example.com',
  );
  await userEvent.fill(page.getByLabelText('Client ID'), 'demo-client');
  await userEvent.click(button(/^Link Forgejo/));
}

const refused =
  (error: string, delayMs = 0) =>
  () =>
    new Promise<Response>((done) =>
      setTimeout(() => done(json({ error }, 400)), delayMs),
    );

test('Forgejo: a refused link shows an alert and moves focus to it', async () => {
  forgejoAnswer = refused('That address is not a Forgejo instance.');
  await open(base);
  await submitForgejo();
  const problem = alert().filter({
    hasText: 'That address is not a Forgejo instance.',
  });
  await expect.element(problem).toBeVisible();
  await expect.poll(() => document.activeElement).toBe(problem.element());
  expect(attr(page.getByLabelText('Client ID'), 'aria-describedby')).toMatch(
    /forgejo-problem/,
  );
});

test('Forgejo: while linking is starting the form is busy and the button says so', async () => {
  forgejoAnswer = refused('slow', 600);
  await open(base);
  await submitForgejo();
  const busy = button('Linking…');
  await expect.element(busy).toBeDisabled();
  expect(document.querySelectorAll('form[aria-busy="true"]')).toHaveLength(1);
  // Once the refusal arrives the form is idle again under its own name.
  await expect.element(button('Link Forgejo')).toBeEnabled();
  expect(document.querySelectorAll('form[aria-busy="true"]')).toHaveLength(0);
});

// Each state the sweep above does not reach gets its own scan, once per
// scheme at the phone width.
const extraStates: Record<string, () => Promise<void>> = {
  'the failed-attempt banner': async () => {
    await open(base, '?error=access_denied', 390);
    await alert().element();
  },
  'the Forgejo form error': async () => {
    forgejoAnswer = refused('That address is not a Forgejo instance.');
    await open(base, '', 390);
    await submitForgejo();
    await expect
      .element(alert().filter({ hasText: 'not a Forgejo' }))
      .toBeVisible();
  },
  'a pending organization request': async () => {
    await open(installApp, '?install=requested', 390);
    await expect.element(text('Waiting for owner approval')).toBeVisible();
  },
};

for (const [name, reach] of Object.entries(extraStates)) {
  for (const colour of SCHEMES) {
    test(`${name}, ${colour}, has no accessibility violations`, async () => {
      await scheme(colour);
      await reach();
      expect(await violations()).toEqual([]);
    });
  }
}

test('reflow: at 320px wide and 175% text nothing scrolls sideways', async () => {
  for (const facts of [base, noRepositories]) {
    const screen = await open(facts, '', 320);
    const style = document.head.appendChild(document.createElement('style'));
    style.textContent = 'html { font-size: 175% !important; }';
    styles.push(style);
    // Name what sticks out, so a failure says where.
    const wide = [...document.querySelectorAll('body *')]
      .filter((e) => e.getBoundingClientRect().right > window.innerWidth)
      .map((e) => `${e.tagName.toLowerCase()}.${e.className}`);
    expect(wide).toEqual([]);
    screen.unmount();
    style.remove();
  }
});

test('holding setup: only Forgejo, and signing in makes the owner', async () => {
  await open(holding);
  await expect
    .element(
      text(
        "Sign in with Forgejo in step 2 and this board is yours. You'll sign in with that account from now on.",
      ),
    )
    .toBeVisible();
  await expect.element(text('This makes you the owner.')).toBeVisible();
  await expect.element(button('Sign in with Forgejo')).toBeVisible();
  await expect
    .element(
      text(
        "While you're here, nobody else can set up this board. That lasts an hour, then what you entered is deleted.",
      ),
    )
    .toBeVisible();
  expect(page.getByRole('heading', { name: 'GitHub' }).elements()).toHaveLength(
    0,
  );
  expect(button('Sign out').elements()).toHaveLength(0);
  expect(
    page.getByRole('link', { name: /Skip for now|Continue/ }).elements(),
  ).toHaveLength(0);
});

test('holding setup after a reset: the app is registered and filled in', async () => {
  await open(holdingAfterReset);
  await expect.element(text('Registered.')).toBeVisible();
  await expect
    .element(page.getByLabelText('Instance address'))
    .toHaveValue('https://git.example.com');
  await expect
    .element(page.getByLabelText('Client ID'))
    .toHaveValue('demo-client');
});

test('holding setup: a cancelled sign-in says the board has no owner yet', async () => {
  await open(holding, '?error=access_denied');
  await expect
    .element(alert())
    .toHaveTextContent(
      "Signing in with Forgejo was cancelled or denied, so this board has no owner yet. Try step 2 again when you're ready.",
    );
});

test('holding setup: Choose another way releases it and goes back', async () => {
  await open(holding);
  await button('Choose another way').click();

  await expect
    .poll(() => vi.mocked(leaveSignIn).mock.calls)
    .toEqual([['/login.html']]);
  expect(released).toBe(1);
});

test('holding setup: a release that fails is said, and nothing moves', async () => {
  releaseStatus = 500;
  await open(holding);
  await button('Choose another way').click();

  await expect
    .element(alert())
    .toHaveTextContent('That did not work. Try again.');
  expect(leaveSignIn).not.toHaveBeenCalled();
});

const heading2 = (name: string) =>
  page.getByRole('heading', { level: 2, name });
const changeButtons =
  /Use a different app|Replace secret or key|Remove saved app/;

test('holding a GitHub setup: only GitHub, and the later steps wait', async () => {
  held = 'github';
  await open(holding);
  await expect.element(heading2('GitHub')).toBeVisible();
  expect(heading2('Forgejo').elements()).toHaveLength(0);
  await expect
    .element(
      text(
        "Sign in with GitHub in step 2 and this board is yours. You'll sign in with that account from now on.",
      ),
    )
    .toBeVisible();
  await expect
    .element(page.getByRole('heading', { name: 'Sign in with GitHub' }))
    .toBeVisible();
  await expect.element(text('Do this after step 1.')).toBeVisible();
  await expect.element(text('Do this after step 2.')).toBeVisible();
  await expect
    .element(text('Repositories show up here once the steps above are done'))
    .toBeVisible();
  await expect.element(button('Create a GitHub App')).toBeVisible();
  await expect.element(button('Enter an existing app instead')).toBeVisible();
  await expect.element(button('Choose another way')).toBeVisible();
  expect(button('Sign out').elements()).toHaveLength(0);
  expect(
    page.getByRole('link', { name: /Skip for now|Continue/ }).elements(),
  ).toHaveLength(0);
});

test('holding a GitHub setup with an app: sign in, and no way to change the app', async () => {
  held = 'github';
  await open(holdingWithApp);
  await expect
    .element(text('App saved. Now sign in with GitHub.'))
    .toBeVisible();
  await expect
    .element(
      text(
        'This makes you the owner. The board also uses this account to find where you install the app.',
      ),
    )
    .toBeVisible();
  await expect.element(button('Sign in with GitHub')).toBeVisible();
  await expect
    .element(
      text('You can change this app in Settings once the board is yours.'),
    )
    .toBeVisible();
  expect(button(changeButtons).elements()).toHaveLength(0);
  expect(document.body.textContent).not.toContain('Linked');
  expect(document.body.textContent).not.toContain('allow it in Account');
});

test('holding a GitHub setup: a webhook that signing in sets is not reported missing', async () => {
  held = 'github';
  await open(holdingWithApp, '', 1280, { ...savedApp, webhook: 'not_set' });
  await expect.element(button('Sign in with GitHub')).toBeVisible();
  expect(document.body.textContent).not.toContain('webhook');
  expect(button('Try the webhook again').elements()).toHaveLength(0);
});

test('holding a GitHub setup: a saved app that cannot be opened points to Choose another way', async () => {
  held = 'github';
  await open(holding, '', 1280, null, { savedUnreadable: true });
  await expect
    .element(
      text(
        'Set the key it was saved with, or press Choose another way below. Until then the board has no GitHub App.',
      ),
    )
    .toBeVisible();
  expect(button(changeButtons).elements()).toHaveLength(0);
});

test('holding a GitHub setup: the sign-in starts, and a refusal is said', async () => {
  held = 'github';
  githubAnswer = () => json({ error: 'nope' }, 429);
  await open(holdingWithApp);
  await button('Sign in with GitHub').click();
  await expect.element(alert()).toBeVisible();
  expect(githubStarts).toBe(1);
});

test('holding a GitHub setup: a cancelled sign-in says the board has no owner yet', async () => {
  held = 'github';
  await open(holding, '?error=access_denied');
  await expect
    .element(alert())
    .toHaveTextContent(
      "Signing in with GitHub was cancelled or denied, so this board has no owner yet. Try step 2 again when you're ready.",
    );
});

test('holding setup: an unknown forge is a failed load, not both cards', async () => {
  statusAnswer = () => json({ error: 'down' }, 500);
  await open(holding);
  await expect
    .element(alert().first())
    .toHaveTextContent('The setup details could not be loaded.');
  expect(heading2('GitHub').elements()).toHaveLength(0);
  expect(heading2('Forgejo').elements()).toHaveLength(0);
});

test('signed in with GitHub: the page says who owns the board', async () => {
  session = { signedInWith: 'GitHub' };
  await open(installApp);
  await expect
    .element(text('Signed in as octo-demo. You own this board.'))
    .toBeVisible();
  await expect
    .element(page.getByRole('link', { name: 'Skip for now' }))
    .toBeVisible();
});

test('signed in with Forgejo: the page says who owns the board', async () => {
  session = { signedInWith: 'Forgejo' };
  const owner = {
    ...linked,
    forgejo: { ...linked.forgejo, linked: true, account: 'demo-owner' },
  };
  await open(owner);
  await expect
    .element(text('Signed in as demo-owner. You own this board.'))
    .toBeVisible();
});

test('Sign out is on the page', async () => {
  await open(base);
  await expect.element(button('Sign out')).toBeVisible();
});

test('Sign out stays on the page when the setup details cannot be loaded', async () => {
  answer = () => new Response('nope', { status: 500 });
  await page.viewport(1280, 900);
  window.fetch = stub as typeof fetch;
  await render(Setup);
  await expect.element(button('Try again')).toBeVisible();
  await expect.element(button('Sign out')).toBeVisible();
  await expect
    .element(page.getByRole('link', { name: 'Skip for now' }))
    .toBeVisible();
});

test('Skip for now does not wait for the setup details', async () => {
  answer = () => new Promise<Response>(() => {});
  await page.viewport(390, 900);
  window.fetch = stub as typeof fetch;
  await render(Setup);
  await expect
    .element(page.getByRole('link', { name: 'Skip for now' }))
    .toBeVisible();
  await expect.element(button('Sign out')).toBeVisible();
});

test('Skip for now keeps focus when the setup details arrive', async () => {
  let arrive = (_: Response) => {};
  answer = () =>
    new Promise<Response>((resolve) => {
      arrive = resolve;
    });
  window.fetch = stub as typeof fetch;
  await render(Setup);
  const skip = page.getByRole('link', { name: 'Skip for now' });
  await expect.element(skip).toBeVisible();
  (skip.element() as HTMLElement).focus();
  const held = document.activeElement;

  arrive(Response.json(base));

  await expect
    .element(text('You can connect either one later in Settings.'))
    .toBeVisible();
  expect(document.activeElement).toBe(held);
});

const rectOf = (selector: string) =>
  (stepOf(1).querySelector(selector) as HTMLElement).getBoundingClientRect();
const appField = (name: string) =>
  page
    .getByRole('region', { name: 'GitHub' })
    .getByLabelText(name, { exact: true });
const stepOf = (n: number) =>
  document.querySelectorAll('.setup-card:first-of-type li.step')[
    n - 1
  ] as HTMLElement;
const stepText = (n: number) =>
  stepOf(n).textContent?.replace(/\s+/g, ' ') ?? '';

test('no app: GitHub has four steps and the later ones say what comes first (#5343)', async () => {
  await open(noApp);
  const github = document.querySelector('.setup-card') as HTMLElement;
  expect(
    [...github.querySelectorAll('li.step h3')].map((h) =>
      h.textContent?.trim(),
    ),
  ).toEqual([
    'Set up the GitHub App',
    'Link your GitHub account',
    'Install the app',
    'Repositories',
  ]);
  expect(stepOf(1).getAttribute('aria-current')).toBe('step');
  await expect.element(button('Create a GitHub App')).toBeVisible();
  await expect.element(button('Enter an existing app instead')).toBeVisible();
  expect(stepText(2)).toContain('Do this after step 1');
  expect(stepText(3)).toContain('Do this after step 2');
  expect(stepText(4)).toContain('Repositories show up here');
  // Nothing in step 2 can be pressed yet, and the old sentence about server
  // settings is gone.
  expect(stepOf(2).querySelector('button')).toBeNull();
  expect(document.body.textContent).not.toContain('GITHUB_APP_CLIENT_ID');
  // Forgejo is as it was: three steps.
  const forgejo = document.querySelectorAll('.setup-card')[1] as HTMLElement;
  expect(forgejo.querySelectorAll('li.step')).toHaveLength(3);
  await expect
    .element(page.getByRole('link', { name: 'Skip for now' }))
    .toBeVisible();
});

test('an app saved here waits for linking and says so (#5343)', async () => {
  await open(base, '', 1280, savedApp);
  await expect
    .element(text('App saved. Now link your GitHub account.'))
    .toBeVisible();
  await expect.element(button('Use a different app')).toBeVisible();
  await expect.element(button('Link GitHub')).toBeVisible();
  expect(stepOf(2).getAttribute('aria-current')).toBe('step');
  expect(await violations()).toEqual([]);
});

test('an app saved here and already linked stops saying so', async () => {
  await open(installApp, '', 1280, savedApp);
  await expect.element(button('Use a different app')).toBeVisible();
  expect(document.body.textContent).not.toContain('App saved. Now link');
});

test('starting the creation from here asks to come back here and notes it', async () => {
  manifestAnswer = () =>
    json({
      postUrl: 'https://github.com/settings/apps/new',
      manifest: { name: 'Forge Dashboard' },
      expiresAt: '',
    });
  // The browser would leave for GitHub here.
  const submit = vi
    .spyOn(HTMLFormElement.prototype, 'submit')
    .mockImplementation(() => {});
  try {
    await open(noApp);
    await userEvent.click(button('Create a GitHub App'));
    await expect.poll(() => submit.mock.calls.length).toBe(1);
    expect(appWrites).toEqual([
      { method: 'POST', body: { webhook: true, returnTo: 'setup' } },
    ]);
    // Back from GitHub, the page reads this note to confirm the app.
    expect(takeAppCreation()).toBe(true);
  } finally {
    submit.mockRestore();
  }
});

test('back from creating the app: the confirmation is announced and step 1 has focus', async () => {
  rememberAppCreation();
  await open(base, '', 1280, savedApp);
  const line = text('App saved. Now link your GitHub account.');
  await expect.element(line).toBeVisible();
  expect(line.element().closest('[aria-live="polite"]')).not.toBeNull();
  await expect
    .element(page.getByRole('heading', { name: 'Set up the GitHub App' }))
    .toHaveFocus();
  // Read once: a reload says nothing more.
  expect(sessionStorage.length).toBe(0);
});

test('entering an app by hand saves it, reads the page again and says it is saved', async () => {
  await open(noApp);
  await userEvent.click(button('Enter an existing app instead'));
  await userEvent.fill(appField('App ID'), '42');
  await userEvent.fill(appField('Client ID'), 'Iv1.demo');
  await userEvent.fill(appField('Client secret'), 'shh');
  await userEvent.fill(
    appField('Private key'),
    '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----',
  );
  const before = reads;
  answer = () =>
    json({ ...base, github: { ...base.github, configured: true } });
  appBody = appStatus(savedApp);
  await userEvent.click(button('Save GitHub App'));
  await expect.poll(() => reads).toBe(before + 1);
  await expect
    .element(text('App saved. Now link your GitHub account.'))
    .toBeVisible();
  expect(stepOf(1).getAttribute('data-state')).toBe('done');
  await expect.element(button('Link GitHub')).toBeVisible();
  expect(await violations()).toEqual([]);
});

test('the manual form fills the card, and the step number and heading stay on one row', async () => {
  for (const width of [390, 768, 1280]) {
    const screen = await open(noApp, '', width);
    await userEvent.click(button('Enter an existing app instead'));
    const input = appField('App ID');
    await expect.element(input).toBeVisible();
    const card = (
      document.querySelector('.setup-card') as HTMLElement
    ).getBoundingClientRect();
    const field = input.element().getBoundingClientRect();
    const num = rectOf('.step-num');
    const head = rectOf('h3');
    // Same row: the number's box overlaps the heading's vertically.
    expect(head.top).toBeLessThan(num.bottom);
    expect(num.top).toBeLessThan(head.bottom);
    if (width === 390) {
      // At a phone the form spans the card, less its padding.
      expect(field.width).toBeGreaterThanOrEqual(card.width - 2 * 20 - 2);
    }
    expect(
      document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    ).toBe(false);
    expect(await violations()).toEqual([]);
    screen.unmount();
  }
});

test('the app text fields on this page use the control border (#5343)', async () => {
  await open(noApp);
  await userEvent.click(button('Enter an existing app instead'));
  const style = getComputedStyle(appField('App ID').element());
  const probe = document.createElement('i');
  probe.style.borderColor = 'var(--control-border)';
  document.body.append(probe);
  const wanted = getComputedStyle(probe).borderTopColor;
  probe.remove();
  expect(style.borderTopColor).toBe(wanted);
});
