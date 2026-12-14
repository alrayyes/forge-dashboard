import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, expect, test, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import './../../../../.storybook/app-styles.ts';
import { goToSignIn } from '../../data/sign-in.js';
import { AXE_TAGS } from '../../dialog-axe';
import { setTimezoneSetting } from '../../time.svelte.js';
import UnreachableBanner from './UnreachableBanner.svelte';
import type { DownForge, SharedFailure } from './unreachable-banner.js';

// Going to the sign-in page would leave the test's page.
vi.mock('../../data/sign-in.js', () => ({ goToSignIn: vi.fn() }));

// The banner that says a forge is unreachable, as the page redraws it: it hands
// over a new list every second. The states a reader sees are stories.

const mounted: ReturnType<typeof mount>[] = [];

const github: DownForge = {
  forge: 'github',
  label: 'GitHub',
  statusPageUrl: 'https://www.githubstatus.com/',
  errorKind: 'unreachable',
  staleSince: '2026-01-01T06:28:00Z',
};

function draw(
  first: DownForge[],
  shared?: SharedFailure,
  onsignin?: () => void,
) {
  const held = new SvelteMap<string, unknown>([
    ['down', first],
    ['earlier', false],
  ]);
  let age = '5m ago';
  let retries = 0;
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(
    mount(UnreachableBanner, {
      target: el,
      props: {
        get down() {
          return held.get('down') as DownForge[];
        },
        shared,
        get earlier() {
          return held.get('earlier') as boolean;
        },
        ago: () => age,
        ...(onsignin ? { onsignin } : {}),
        onretry: () => {
          retries++;
        },
      },
    }),
  );
  flushSync();
  const banner = () => el.querySelector<HTMLElement>('#unreachable-banner');
  const words = () =>
    el
      .querySelector('.unreachable-banner-text')
      ?.textContent?.replace(/\s+/g, ' ')
      .trim();
  return {
    el,
    banner,
    words,
    retries: () => retries,
    show(down: DownForge[], at = age) {
      age = at;
      held.set('down', down);
      flushSync();
    },
    earlier(on: boolean) {
      held.set('earlier', on);
      flushSync();
    },
  };
}

function watch(node: Node) {
  const observer = new MutationObserver(() => {});
  observer.observe(node, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
  });
  return () => observer.takeRecords();
}

afterEach(async () => {
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  vi.unstubAllGlobals();
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
  setTimezoneSetting('');
});

test('draws nothing while no forge is down', () => {
  const { el } = draw([]);

  expect(el.childElementCount).toBe(0);
});

test('arrives when a forge goes down and leaves when it answers', () => {
  const { show, banner } = draw([]);

  show([github]);
  expect(banner()?.getAttribute('role')).toBe('status');

  show([]);
  expect(banner()).toBeNull();
});

test('writes nothing when a new list says the same', () => {
  const { show, banner } = draw([github]);
  const written = watch(banner() as HTMLElement);

  show([{ ...github }]);

  expect(written()).toEqual([]);
});

// The age counts (#3745). It is in a live=off span, so counting is not read out.
test('counting the age writes inside its own span only', () => {
  const { show, banner } = draw([github]);
  const age = banner()?.querySelector('[aria-live="off"]') as HTMLElement;
  const written = watch(banner() as HTMLElement);

  show([{ ...github }], '6m ago');

  expect(age.textContent).toBe('6m ago');
  const records = written();
  expect(records.length).toBeGreaterThan(0);
  for (const record of records) expect(age.contains(record.target)).toBe(true);
});

test('keeps its element, and Retry its focus, when the words change', () => {
  const { show, banner, words } = draw([github]);
  const first = banner();
  const retry = first?.querySelector('button') as HTMLButtonElement;
  retry.focus();

  show([github, { forge: 'forgejo', label: 'Forgejo' }]);

  expect(words()).toMatch(/^GitHub and Forgejo are unreachable\./);
  expect(banner()).toBe(first);
  expect(document.activeElement).toBe(retry);
});

test('adds the line about marked rows to the sentence, and takes it out', () => {
  const { earlier, banner, words } = draw([github]);
  const first = banner();
  const without = words();

  earlier(true);
  expect(words()).toBe(
    `${without} Rows marked Earlier data may be an earlier answer, and no action can run on them while this lasts.`,
  );
  expect(banner()).toBe(first);

  earlier(false);
  expect(words()).toBe(without);
});

test('Retry asks the page', () => {
  const { banner, retries } = draw([github]);
  const retry = banner()?.querySelector('button') as HTMLButtonElement;

  expect(retry.type).toBe('button');
  retry.click();

  expect(retries()).toBe(1);
});

// The time is read in the saved zone, which can arrive after the banner.
test('a changed time zone redraws the time without a new list', () => {
  setTimezoneSetting('UTC');
  const { words } = draw([github]);
  expect(words()).toContain('UTC');

  setTimezoneSetting('Asia/Tokyo');
  flushSync();

  expect(words()).toContain('GMT+9');
});

// The banner's styles moved with it.
test('is drawn as a sticky box with a 44px Retry', () => {
  const { banner } = draw([github]);
  const box = banner() as HTMLElement;
  const retry = box.querySelector('button') as HTMLElement;
  const link = box.querySelector('a') as HTMLElement;

  expect(getComputedStyle(box).position).toBe('sticky');
  expect(getComputedStyle(box).borderTopStyle).toBe('solid');
  expect(retry.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  expect(getComputedStyle(link).textDecorationLine).toBe('none');
});

// The details a person can open (#4977). The page redraws the banner every
// second, so the open state and the focus must stay put.
const failed: DownForge = {
  ...github,
  failure: {
    path: 'deadline',
    at: '2026-01-01T09:00:00Z',
    consecutive: 3,
    lastReadAt: '2026-01-01T06:28:00Z',
    request: 'refresh',
  },
};

test('has no details while the server sends no failure', () => {
  const { banner } = draw([github]);

  expect(banner()?.querySelector('details')).toBeNull();
});

test('details are closed at first and say what, when, how many and last read per forge', () => {
  const { banner } = draw([failed]);
  const details = banner()?.querySelector('details') as HTMLDetailsElement;

  expect(details.open).toBe(false);
  const text = details.textContent?.replace(/\s+/g, ' ');
  expect(text).toContain('GitHub. The last refresh got no answer in time');
  expect(text).toMatch(/Recorded: Jan 1, /);
  expect(text).toContain('In a row: 3 refreshes');
  expect(text).toMatch(/Rows last read: Jan 1, /);
});

test('the summary opens and closes the details from the keyboard', async () => {
  const { banner } = draw([failed]);
  const details = banner()?.querySelector('details') as HTMLDetailsElement;
  const summary = details.querySelector('summary') as HTMLElement;

  summary.focus();
  summary.click();
  expect(details.open).toBe(true);
  expect(document.activeElement).toBe(summary);
  expect(summary.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});

test('a redraw keeps the details open, the same elements and the focus on the summary', () => {
  const { show, banner } = draw([failed]);
  const first = banner();
  const details = first?.querySelector('details') as HTMLDetailsElement;
  const summary = details.querySelector('summary') as HTMLElement;
  details.open = true;
  summary.focus();

  show([
    {
      ...failed,
      failure: { ...(failed.failure as object), consecutive: 4 } as never,
    },
  ]);

  expect(banner()).toBe(first);
  expect(banner()?.querySelector('details')).toBe(details);
  expect(details.open).toBe(true);
  expect(document.activeElement).toBe(summary);
  expect(details.textContent).toContain('4 refreshes');
});

test('a redraw that says the same writes nothing into the details', () => {
  const { show, banner } = draw([failed]);
  const details = banner()?.querySelector('details') as HTMLElement;
  const written = watch(details);

  show([{ ...failed }]);

  expect(written()).toEqual([]);
});

test('says the problem looks local, with the signals in the details, only when the server says so', () => {
  const two: DownForge[] = [
    github,
    { ...github, forge: 'forgejo', label: 'Forgejo' },
  ];
  const local = draw(two, { looksLocal: true, signals: ['dns', 'timeout'] });

  expect(local.words()).toContain(
    'This looks like a problem on this side, not at the forges.',
  );
  const details = local
    .banner()
    ?.querySelector('details') as HTMLDetailsElement;
  const text = details.textContent?.replace(/\s+/g, ' ');
  expect(text).toContain('The name did not resolve');
  expect(text).toContain('No answer in time');

  expect(local.words()).toMatch(
    /^GitHub and Forgejo did not answer this server\./,
  );
  expect(local.words()).not.toContain('unreachable');

  const quiet = draw(two, { looksLocal: false, signals: ['dns'] });
  expect(quiet.words()).not.toContain('this side');
  expect(quiet.banner()?.querySelector('details')).toBeNull();
});

test('says how many repositories show older data and the freshest read, only when sent', () => {
  const { words } = draw([
    { ...github, staleRepoCount: 3, freshestReadAt: '2026-01-01T07:30:00Z' },
  ]);

  expect(words()).toMatch(
    /GitHub: 3 repositories show older data\. The freshest read was .+\./,
  );
  expect(draw([github]).words()).not.toContain('older data');
});

// Several hosts of one forge kind each send an entry, so neither the kind nor
// the sentence alone can key the lists in the banner (the ones that name the
// forge's details, and the lines about older data). Two hosts that fail in
// the same way print the same words.
test('two unreachable hosts of one kind are both drawn, with their details', () => {
  const host: DownForge = {
    forge: 'alpha',
    label: 'Alpha',
    errorKind: 'unreachable',
    staleSince: '2026-01-01T06:28:00Z',
    staleRepoCount: 3,
    failure: {
      path: 'error',
      request: 'refresh',
      fault: 'timeout',
      at: '2026-01-01T06:30:00Z',
      consecutive: 2,
    } as DownForge['failure'],
  };

  const { el } = draw([host, { ...host }]);

  expect(el.querySelectorAll('.unreachable-banner-forge').length).toBe(2);
  expect(
    [...el.querySelectorAll('.unreachable-banner-incident')].filter((n) =>
      n.textContent?.includes('older data'),
    ).length,
  ).toBe(2);
});

// Why a browser: only the mounted banner proves the failure's facts reach the
// Copy button's props and the clipboard call. The builder's unit test can't see
// that the banner passes them on, nor that the scrub runs on the way (#6912).
test('Copy error details puts the failure facts on the clipboard, scrubbed', async () => {
  const written: string[] = [];
  vi.stubGlobal('navigator', {
    ...navigator,
    clipboard: {
      writeText: async (text: string) => {
        written.push(text);
      },
    },
  });
  const { el } = draw([
    {
      forge: 'example',
      label: 'Example',
      errorKind: 'unreachable',
      staleSince: '2026-01-01T06:28:00Z',
      failure: {
        path: 'error',
        at: '2026-01-01T09:00:00Z',
        consecutive: 3,
        lastReadAt: '2026-01-01T06:28:00Z',
        request: 'listing',
        fault: 'dns',
      },
      staleRepoCount: 2,
      freshestReadAt: '2026-01-01T07:30:00Z',
    },
  ]);
  const button = el.querySelector('.load-failure-copy') as HTMLButtonElement;

  expect(button.textContent?.trim()).toBe('Copy error details');
  button.click();
  await vi.waitFor(() => expect(written).toHaveLength(1));

  const lines = written[0].split('\n');
  expect(lines).toContain('Example error kind: unreachable');
  expect(lines).toContain('Example: What: The last refresh failed.');
  expect(lines).toContain('Example: How it failed: The name did not resolve');
  expect(
    lines.some((l) => l.startsWith('Example: In a row: 3 refreshes')),
  ).toBe(true);
  expect(lines.some((l) => l.includes('2 repositories show older data'))).toBe(
    true,
  );
  expect(lines).toContain('Forge: Example');
});

// Why a mounted banner: only it joins the headline to the facts on the
// clipboard. A forge restarting with a fresh read copies the same headline it
// shows (#6925); the wording itself is pinned in the unit tests.
test('a restarting forge with a fresh read copies the headline it shows', async () => {
  const written: string[] = [];
  vi.stubGlobal('navigator', {
    ...navigator,
    clipboard: {
      writeText: async (text: string) => {
        written.push(text);
      },
    },
  });
  const { el } = draw([
    {
      forge: 'example',
      label: 'Example',
      errorKind: 'unreachable',
      staleSince: '2026-01-01T09:00:00Z',
      freshestReadAt: '2026-01-01T09:00:00Z',
      freshRead: true,
      startupGap: true,
    },
  ]);

  expect(el.querySelector('strong')?.textContent).toBe(
    "Example's last full refresh failed.",
  );
  (el.querySelector('.load-failure-copy') as HTMLButtonElement).click();
  await vi.waitFor(() => expect(written).toHaveLength(1));
  expect(written[0]).toContain("Example's last full refresh failed.");
  expect(written[0]).not.toContain('starting up');
});

// Why a mounted banner: only it shows the Sign in button for the one cause and
// wires it to the page's sign-in route. The wording and which cause offers it
// are pinned in the unit tests (#6954).
const expired: DownForge = {
  forge: 'example',
  label: 'Example',
  errorKind: 'signin_expired',
  staleSince: '2026-01-01T06:28:00Z',
};
const buttons = (el: HTMLElement) =>
  [...el.querySelectorAll('button')].map((b) => b.textContent?.trim());

test('an expired sign-in has a Sign in button, 44px, and no Retry or status link', () => {
  let signins = 0;
  const { el } = draw([expired], undefined, () => {
    signins++;
  });

  expect(buttons(el)).toEqual(['Sign in', 'Copy error details']);
  expect(el.querySelector('a')).toBeNull();
  const signin = el.querySelector('.unreachable-banner-signin') as HTMLElement;
  expect(signin.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  signin.focus();
  expect(document.activeElement).toBe(signin);
  signin.click();
  expect(signins).toBe(1);
});

test('Sign in goes to the sign-in page when the page passes nothing', async () => {
  const { el } = draw([expired]);

  (el.querySelector('.unreachable-banner-signin') as HTMLElement).click();

  expect(goToSignIn).toHaveBeenCalledTimes(1);
});

test('any other cause has no Sign in button, and keeps Retry', () => {
  const { el } = draw([{ ...expired, errorKind: 'unreachable' }]);

  expect(buttons(el)).toEqual(['Retry', 'Copy error details']);
});

test('an expired sign-in copies its cause code and the headline it shows', async () => {
  const written: string[] = [];
  vi.stubGlobal('navigator', {
    ...navigator,
    clipboard: {
      writeText: async (text: string) => {
        written.push(text);
      },
    },
  });
  const { el } = draw([expired]);

  (el.querySelector('.load-failure-copy') as HTMLButtonElement).click();
  await vi.waitFor(() => expect(written).toHaveLength(1));

  expect(written[0].split('\n')).toContain(
    'Example error kind: signin_expired',
  );
  expect(written[0]).toContain('Example needs you to sign in again.');
});

// Copy is drawn by a child component, which this banner's scoped rules miss.
test('Copy error details looks like the other buttons of the banner', () => {
  const page = draw([expired]);
  const look = (selector: string) => {
    const button = page.el.querySelector(selector);
    if (!button) throw new Error(`no ${selector}`);
    const style = getComputedStyle(button);
    return {
      height: style.minHeight,
      radius: style.borderTopLeftRadius,
      padding: style.paddingLeft,
      size: style.fontSize,
      weight: style.fontWeight,
    };
  };
  expect(look('.load-failure-copy')).toEqual(
    look('.unreachable-banner-signin'),
  );
});

// On a phone the banner is as tall as its message plus its two controls, with
// no empty block between them (#3802).
for (const scheme of ['dark', 'light'] as const) {
  for (const width of [360, 390, 1280]) {
    test(`the banner has no empty gap at ${width}px, ${scheme}`, async () => {
      await cdp().send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value: scheme }],
      });
      await page.viewport(width, 800);
      const { banner, show } = draw([github]);
      show([{ ...github }], '26m ago');
      const root = banner() as HTMLElement;
      const part = (selector: string) =>
        root.querySelector(selector) as HTMLElement;
      const box = (selector: string) => part(selector).getBoundingClientRect();
      await document.fonts.ready;

      const bannerBox = root.getBoundingClientRect();
      const text = box('.unreachable-banner-text');
      const status = box('.unreachable-banner-link');
      const retry = box('.unreachable-banner-retry:not(a)');
      expect(status.height).toBeGreaterThanOrEqual(44);
      expect(retry.height).toBeGreaterThanOrEqual(44);

      // The message is as tall as the lines it holds, not a flex-basis.
      const range = document.createRange();
      range.selectNodeContents(part('.unreachable-banner-text'));
      expect(text.height).toBeLessThanOrEqual(
        range.getBoundingClientRect().height + 2,
      );
      // Content height: stacked on a phone, side by side on a desktop.
      const content =
        width <= 480
          ? text.height + status.height + retry.height + 2 * 12
          : Math.max(text.height, status.height, retry.height);
      // Padding 12 + 12, borders 2, row gap(s) with a small tolerance.
      expect(bannerBox.height).toBeLessThanOrEqual(content + 24 + 2 + 8);

      // Message and both controls are in view together.
      expect(retry.bottom).toBeLessThanOrEqual(800);

      // The age ticking does not move the banner.
      show([{ ...github }], '27m ago');
      expect(root.textContent).toContain('27m ago');
      expect(root.getBoundingClientRect().height).toBe(bannerBox.height);

      const results = await axe.run(root, { runOnly: AXE_TAGS });
      expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
      expect(results.passes.map((p) => p.id)).toContain('color-contrast');
    });
  }
}
