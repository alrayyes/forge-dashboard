import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Setup from '../routes/setup/+page.svelte';

// The first-login "Set up your board" page (#4026) over stand-in answers from
// GET /api/v1/setup, with the app's styles: each state's words and controls,
// the failure banners, the Forgejo form, and the page at phone width, in both
// colour schemes and at large text. Moved from tests/first-login-setup.spec.ts
// (#5931); what stays there needs navigation, the clipboard or the real server.

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const SCHEMES = ['light', 'dark'] as const;
const WIDTHS = [390, 1280];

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
    choices: null as { instanceUrl: string } | null,
  },
};
type Facts = typeof linked;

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
const states: Record<string, Facts> = {
  'nothing linked': base,
  'install the app': installApp,
  'ready to continue': linked,
  'no repositories visible': noRepositories,
};

const realFetch = window.fetch;
const styles: HTMLStyleElement[] = [];
let answer: () => Response | Promise<Response> = () => json(base);
let forgejoAnswer: () => Response | Promise<Response> = () =>
  json({ error: 'not stubbed' }, 404);
let reads = 0;
let unstubbed: string[] = [];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function stub(input: RequestInfo | URL, init?: RequestInit) {
  const path = new URL(String(input), window.location.origin).pathname;
  if (path === '/api/version') return Promise.resolve(json({ version: 'dev' }));
  if (path === '/api/v1/setup') {
    reads++;
    return Promise.resolve(answer());
  }
  if (path === '/api/v1/connections/forgejo' && init?.method === 'POST')
    return Promise.resolve(forgejoAnswer());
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

async function open(facts: Facts | null, query = '', width = 1280) {
  if (facts) answer = () => json(facts);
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
    typeof words === 'string' ? new RegExp(escapeRe(words)) : words,
  );
const attr = (locator: { element(): Element }, name: string) =>
  locator.element().getAttribute(name);

const violations = async () =>
  (await axe.run(document, { runOnly: WCAG })).violations.map(
    (v) => `${v.id}: ${v.help}`,
  );

for (const [name, facts] of Object.entries(states)) {
  for (const width of WIDTHS) {
    for (const colour of SCHEMES) {
      test(`${name} at ${width}px, ${colour}`, async () => {
        await scheme(colour);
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

test('nothing linked: Continue is shut and says why', async () => {
  await open(base);
  expect(attr(button('Continue'), 'aria-disabled')).toBe('true');
  await expect
    .element(text('Set up GitHub or Forgejo to continue'))
    .toBeVisible();
  await expect.element(button('Authorize with GitHub')).toBeVisible();
});

test('authorized, not installed: the account row and the install link', async () => {
  await open(installApp);
  await expect.element(text('octo-demo')).toBeVisible();
  await expect.element(text('Not installed')).toBeVisible();
  const install = page.getByRole('link', {
    name: 'Install on GitHub (opens in a new tab)',
  });
  expect(attr(install, 'href')).toBe(linked.github.installUrl);
  expect(attr(install, 'target')).toBe('_blank');
  expect(attr(install, 'rel')).toMatch(/noopener/);
  await expect.element(button('Check again')).toBeVisible();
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
    expect(attr(button('Continue'), 'aria-disabled')).toBe('true');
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

test('a failed app creation says so instead of the fallback and passes axe', async () => {
  for (const [code, words] of [
    ['app_creation_failed', /could not finish creating the app/],
    ['app_invalid_state', /Start again with Create a GitHub App/],
  ] as const) {
    const screen = await open(base, `?error=${code}`);
    await expect.poll(() => alert().element().textContent).toMatch(words);
    expect(alert().element().textContent).toContain('nothing was saved');
    expect(page.getByText('Something went wrong').elements()).toHaveLength(0);
    expect(await violations()).toEqual([]);
    screen.unmount();
  }
});

test('a saved or unsaved app says which, never the fallback, and passes axe at 390 and 1280', async () => {
  for (const width of WIDTHS) {
    let screen = await open(base, '?error=app_save_failed', width);
    await expect
      .poll(() => alert().element().textContent)
      .toContain('GitHub created the app');
    const lost = alert().element().textContent;
    expect(lost).toContain('could not save it');
    expect(lost).toContain('Delete the app on GitHub');
    expect(page.getByText('Something went wrong').elements()).toHaveLength(0);
    expect(await violations()).toEqual([]);
    screen.unmount();

    screen = await open(base, '?error=apply_failed', width);
    await expect
      .poll(() => alert().element().textContent)
      .toContain('could not apply it');
    expect(alert().element().textContent).not.toContain('nothing was saved');
    expect(page.getByText('Something went wrong').elements()).toHaveLength(0);
    expect(await violations()).toEqual([]);
    screen.unmount();
  }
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
  await userEvent.click(button(/^Authorize with Forgejo/));
}

const refused =
  (error: string, delayMs = 0) =>
  () =>
    new Promise<Response>((done) =>
      setTimeout(() => done(json({ error }, 400)), delayMs),
    );

test('Forgejo: a refused Authorize shows an alert and moves focus to it', async () => {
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

test('Forgejo: while Authorize is starting the form is busy and the button says so', async () => {
  forgejoAnswer = refused('slow', 600);
  await open(base);
  await submitForgejo();
  const busy = button('Authorizing…');
  await expect.element(busy).toBeDisabled();
  expect(document.querySelectorAll('form[aria-busy="true"]')).toHaveLength(1);
  // Once the refusal arrives the form is idle again under its own name.
  await expect.element(button('Authorize with Forgejo')).toBeEnabled();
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
});
