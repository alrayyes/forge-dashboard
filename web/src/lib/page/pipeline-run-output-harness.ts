// The part of Playwright's API that the component tests use, over Vitest's
// browser mode; search for imports of this file to find them. The
// tests moved here from tests/ (#5931) with their bodies as they were: only
// what `page` means changed. The real pages are
// mounted with the app's styles; the server is stood in for by `page.route` and
// the fake EventSource of tests/fake-stream-helper.ts.
import axe from 'axe-core';
import {
  afterEach,
  beforeEach,
  describe,
  expect as vexpect,
  vi,
  test as vtest,
} from 'vitest';
import { cdp, commands, userEvent, page as vpage } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import { ReleasesBoard } from '#lib/features/releases/index.js';
import Branches from '../../routes/(app)/+page.svelte';
import AuditLog from '../../routes/(app)/audit-log/+page.svelte';
import Insights from '../../routes/(app)/insights/+page.svelte';
import Settings from '../../routes/(app)/settings/+page.svelte';
import { checkFeed } from '../check-feed';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '../data/dashboard-read.svelte.js';
import { detailsCache, detailsPrefetcher } from '../data/details-cache';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import { emptyDetails } from '../data/pull-dashboard-fixture';
import Dashboard from './Dashboard.svelte';

const TIMEOUT = 5000;
const realFetch = window.fetch;
const realEventSource = window.EventSource;
const realExecCommand = Object.getOwnPropertyDescriptor(
  document,
  'execCommand',
);
const realSelect = HTMLTextAreaElement.prototype.select;

// Taken before any test fakes the clock, which would stop the frames.
const nextFrame = window.requestAnimationFrame.bind(window);
const frame = () => new Promise<void>((done) => nextFrame(() => done()));

// Resolves once `el` has kept its box for two frames, as Playwright's own wait
// before input does. A touch sent sooner can miss.
async function settled(el: Element) {
  let before = '';
  await vexpect
    .poll(async () => {
      await frame();
      await frame();
      const { x, y, width, height } = el.getBoundingClientRect();
      const now = `${x},${y},${width},${height}`;
      const same = now === before;
      before = now;
      return same;
    })
    .toBe(true);
}

// ---------------------------------------------------------------- network

type Fulfil = {
  status?: number;
  contentType?: string;
  body?: string;
  json?: unknown;
  headers?: Record<string, string>;
};
export type Route = {
  request: () => {
    url: () => string;
    method: () => string;
    postDataJSON: () => unknown;
  };
  fulfill: (r: Fulfil) => Promise<void>;
  abort: () => Promise<void>;
  fallback: () => Promise<void>;
};
type Handler = (route: Route) => unknown;

type Matches = (url: string) => boolean;

let routes: {
  pattern: string | ((url: URL) => boolean);
  matches: Matches;
  handler: Handler;
}[] = [];
let unstubbed: string[] = [];
type Sent = { url: () => string; postDataJSON: () => unknown };
let requestListeners: ((r: Sent) => void)[] = [];
type Answered = { url: () => string; ok: () => boolean };
let responseWaits: ((r: Answered) => void)[] = [];

const glob = (pattern: string) =>
  new RegExp(
    `^${pattern
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*|\*/g, (m) => (m === '**' ? '.*' : '[^/]*'))}$`,
  );

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// What the pages ask for that no test here is about.
const DEFAULTS: Record<string, unknown> = {
  '/api/v1/status': { phase: 'ready', version: 'dev' },
  '/api/v1/settings/filter-state': {},
  '/api/v1/packages': { packages: [], registryReleases: [] },
  '/api/v1/pull-requests/details': emptyDetails(),
  // The Branches page counts these for its tab before the tab is opened.
  '/api/v1/scheduled-workflows': { workflows: [], unread: [] },
};

function responseFor(answered: Fulfil) {
  const { status = 200, contentType, body, json: value, headers } = answered;
  if (value !== undefined) return json(value, status);
  return new Response(status === 204 ? null : (body ?? ''), {
    status,
    headers: {
      ...(contentType && { 'Content-Type': contentType }),
      ...headers,
    },
  });
}

async function stubFetch(input: RequestInfo | URL, init?: RequestInit) {
  const request = input instanceof Request ? input : undefined;
  const url = new URL(request?.url ?? String(input), window.location.origin)
    .href;
  const sent = init?.body ?? (await request?.clone().text());
  for (const l of requestListeners)
    l({ url: () => url, postDataJSON: () => JSON.parse(String(sent)) });
  // Newest first, as in Playwright: fallback() hands on to the one before.
  const matching = routes.filter((r) => r.matches(url)).reverse();
  return new Promise<Response>((resolve, reject) => {
    // As the real fetch does when the page gives up on a read.
    init?.signal?.addEventListener('abort', () =>
      reject(new DOMException('The operation was aborted.', 'AbortError')),
    );
    const answer = async (at: number): Promise<void> => {
      const route = matching[at];
      if (!route) {
        resolve(unrouted(url, init));
        return;
      }
      await route.handler({
        request: () => ({
          url: () => url,
          method: () => init?.method ?? 'GET',
          postDataJSON: () => JSON.parse(String(sent)),
        }),
        fulfill: async (answered) => {
          const { status = 200 } = answered;
          const seen = { url: () => url, ok: () => status < 300 };
          for (const wait of responseWaits) wait(seen);
          resolve(responseFor(answered));
        },
        abort: async () => reject(new TypeError('Failed to fetch')),
        fallback: () => answer(at + 1),
      });
    };
    void answer(0);
  });
}

function unrouted(url: string, init?: RequestInit) {
  const path = new URL(url).pathname;
  // A stored save has no body to answer with; only the read does.
  if (path === '/api/v1/settings/filter-state' && init?.method === 'PUT')
    return new Response(null, { status: 204 });
  if (path in DEFAULTS) return json(DEFAULTS[path]);
  // A watch left over from the test before can be posted ahead of this test's
  // first route, so a file can't stub it in time. The server answers 204. The
  // answer stops at the first route: from there a missing stub fails the test.
  if (
    routes.length === 0 &&
    path === '/api/v1/dashboard/stream/watch' &&
    init?.method === 'POST'
  )
    return new Response(null, { status: 204 });
  // No connection has anything to say here either.
  if (ABSENT.has(path) || path.startsWith('/api/v1/connections/'))
    return json({ error: 'not found' }, 404);
  unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
  return json({ error: 'not stubbed' }, 404);
}

// The cards of Main branches that read their own routes. No test here is about
// them, so each is told there is nothing at the route.
const ABSENT = new Set(
  [
    'secret-alerts',
    'vulnerability-reports',
    'code-scanning-alerts',
    'push-mirrors',
    'offline-runners',
    'access-changes',
    // The details dialog asks which workflows can be run by hand.
    'workflows',
  ].map((path) => `/api/v1/${path}`),
);

// ---------------------------------------------------------------- locators

type Name = string | RegExp;
type ByOptions = {
  name?: Name;
  exact?: boolean;
  level?: number;
  checked?: boolean;
  disabled?: boolean;
};
type HasText = { hasText?: Name };
type Box = { x: number; y: number; width: number; height: number };

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const textOf = (el: Element) => squash(el.textContent ?? '');
const hasText = (el: Element, want: Name) =>
  typeof want === 'string'
    ? textOf(el).toLowerCase().includes(squash(want).toLowerCase())
    : want.test(textOf(el));

function isVisible(el: Element): boolean {
  // A `display: contents` element has no box of its own; Playwright calls it
  // visible when something inside it is.
  if (getComputedStyle(el).display === 'contents')
    return [...el.children].some(isVisible);
  const box = el.getBoundingClientRect();
  return (
    el.isConnected &&
    box.width > 0 &&
    box.height > 0 &&
    // False inside a closed <details>, as Playwright reads it.
    el.checkVisibility({ visibilityProperty: true })
  );
}

// A checkbox holds its state itself, a switch in aria-checked.
const isChecked = (el: Element) =>
  el instanceof HTMLInputElement
    ? el.checked
    : el.getAttribute('aria-checked') === 'true';

const unique = <T>(all: T[]) => [...new Set(all)];

export class Locator {
  constructor(
    private readonly find: () => Element[],
    readonly label: string,
  ) {}

  all() {
    return this.find();
  }

  page() {
    return page;
  }

  async innerText() {
    // biome-ignore lint/performance/useDomNodeTextContent: the rendered text, as Playwright's innerText reads it
    return (await this.one()).innerText;
  }

  private within(label: string, query: (root: Element) => Element[]): Locator {
    return new Locator(
      () => unique(this.find().flatMap(query)),
      `${this.label} ${label}`,
    );
  }

  getByRole(role: string, options: ByOptions = {}) {
    return this.within(`role=${role} ${options.name ?? ''}`, (root) =>
      vpage
        .elementLocator(root)
        // Playwright matches part of a name unless told otherwise.
        .getByRole(role as 'button', { exact: false, ...options })
        .elements(),
    );
  }

  getByTestId(id: string) {
    return this.locator(`[data-testid="${id}"]`);
  }

  getByLabel(text: Name) {
    return this.within(`label=${text}`, (root) =>
      vpage
        .elementLocator(root)
        .getByLabelText(text, { exact: false })
        .elements(),
    );
  }

  getByText(text: Name, options: { exact?: boolean } = {}) {
    return this.within(`text=${text}`, (root) =>
      vpage
        .elementLocator(root)
        .getByText(text, { exact: false, ...options })
        .elements(),
    );
  }

  locator(selector: string, options: HasText = {}) {
    // `:visible` is Playwright's own, so it is applied here.
    const css = selector.replace(/:visible$/, '');
    const found = this.within(selector, (root) =>
      [...root.querySelectorAll(css)].filter(
        (el) => css === selector || isVisible(el),
      ),
    );
    return options.hasText === undefined ? found : found.filter(options);
  }

  filter({ hasText: want, visible }: HasText & { visible?: boolean }) {
    return new Locator(
      () =>
        this.find().filter(
          (el) =>
            (want === undefined || hasText(el, want)) &&
            (visible === undefined || isVisible(el) === visible),
        ),
      `${this.label} hasText=${want} visible=${visible}`,
    );
  }

  async count() {
    return this.find().length;
  }

  nth(n: number) {
    return new Locator(
      () => this.find().slice(n, n + 1),
      `${this.label}[${n}]`,
    );
  }

  first() {
    return this.nth(0);
  }

  last() {
    return new Locator(() => this.find().slice(-1), `${this.label}[last]`);
  }

  // Playwright's strictness: an action or a read needs exactly one element.
  async one(): Promise<HTMLElement> {
    await vexpect
      .poll(() => this.find().length, {
        timeout: TIMEOUT,
        message: `one element for ${this.label}`,
      })
      .toBe(1);
    return this.find()[0] as HTMLElement;
  }

  // `force` skips Playwright's wait for an enabled control, which an
  // aria-disabled one never passes.
  async click(
    options: { force?: boolean; position?: { x: number; y: number } } = {},
  ) {
    const el = await this.one();
    // As Playwright's own click does first. Vitest's click waits out the test
    // for a control far below a 225px tall frame.
    el.scrollIntoView({ block: 'nearest' });
    await userEvent.click(el, options);
  }

  async tap() {
    const el = await this.one();
    el.scrollIntoView({ block: 'nearest' });
    await settled(el);
    const box = el.getBoundingClientRect();
    const point = onTopPage(box.x + box.width / 2, box.y + box.height / 2);
    await cdp().send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [point],
    });
    await cdp().send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
  }

  async hover() {
    await userEvent.hover(await this.one());
  }

  async selectOption(value: string) {
    await vpage.elementLocator(await this.one()).selectOptions(value);
  }

  async focus() {
    (await this.one()).focus();
  }

  async fill(value: string) {
    await userEvent.fill(await this.one(), value);
  }

  async getAttribute(name: string) {
    return (await this.one()).getAttribute(name);
  }

  async textContent() {
    return (await this.one()).textContent;
  }

  async press(key: string) {
    await this.focus();
    await keyboard.press(key);
  }

  async setChecked(on: boolean) {
    const el = await this.one();
    if (isChecked(el) === on) return;
    await userEvent.click(el);
    // Read again: a switch may be drawn anew by the press.
    await vexpect
      .poll(() => this.find().map(isChecked), { timeout: TIMEOUT })
      .toEqual([on]);
  }

  check() {
    return this.setChecked(true);
  }

  uncheck() {
    return this.setChecked(false);
  }

  async scrollIntoViewIfNeeded() {
    (await this.one()).scrollIntoView({ block: 'nearest' });
  }

  async boundingBox(): Promise<Box | null> {
    const el = await this.one();
    if (!isVisible(el)) return null;
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x, y, width, height };
  }

  async evaluate<R, E extends Element = HTMLElement, A = undefined>(
    fn: (el: E, arg: A) => R,
    arg?: A,
  ) {
    return fn((await this.one()) as unknown as E, arg as A);
  }

  async evaluateAll<R>(fn: (els: HTMLElement[]) => R) {
    return fn(this.find() as HTMLElement[]);
  }
}

const body = () => new Locator(() => [document.body], 'page');

// tests/actions-dialog-helper.ts, which imports Playwright.
export async function openActionsDialog(row: Locator) {
  await row.getByRole('button', { name: /^#\d+ / }).click();
  const dialog = body().getByRole('dialog', {
    name: /^Pull request details/,
  });
  await expect(dialog).toBeVisible();
  return dialog;
}

// ---------------------------------------------------------------- input

// Where a point of the test's frame is on the page CDP sends input to. Vitest
// scales the frame down when the viewport is larger than the window.
function onTopPage(x: number, y: number) {
  const frame = window.frameElement;
  if (!frame) return { x, y };
  const box = frame.getBoundingClientRect();
  const scale = box.width / window.innerWidth;
  return { x: box.x + x * scale, y: box.y + y * scale };
}

const keyboard = {
  async press(key: string) {
    await userEvent.keyboard(
      key === 'Shift+Tab' ? '{Shift>}{Tab}{/Shift}' : `{${key}}`,
    );
  },
};

let pointer = { x: 0, y: 0 };
let pressed = false;

async function mouseEvent(type: string, extra: Record<string, unknown> = {}) {
  await cdp().send('Input.dispatchMouseEvent', {
    type: type as 'mouseMoved',
    ...onTopPage(pointer.x, pointer.y),
    button: pressed || type !== 'mouseMoved' ? 'left' : 'none',
    buttons: pressed ? 1 : 0,
    ...extra,
  });
}

const mouse = {
  async move(x: number, y: number, { steps = 1 } = {}) {
    const from = pointer;
    for (let i = 1; i <= steps; i++) {
      pointer = {
        x: from.x + ((x - from.x) * i) / steps,
        y: from.y + ((y - from.y) * i) / steps,
      };
      await mouseEvent('mouseMoved');
    }
  },
  async down() {
    pressed = true;
    await mouseEvent('mousePressed', { clickCount: 1 });
  },
  async up() {
    pressed = false;
    await mouseEvent('mouseReleased', { clickCount: 1 });
  },
  async click(x: number, y: number) {
    await mouse.move(x, y);
    await mouse.down();
    await mouse.up();
  },
  async wheel(deltaX: number, deltaY: number) {
    await mouseEvent('mouseWheel', { button: 'none', deltaX, deltaY });
  },
};

// ---------------------------------------------------------------- page

let initScripts: (() => void)[] = [];
let media: Record<string, string> = {};
let styles: HTMLStyleElement[] = [];
let errorListeners: ((e: Error) => void)[] = [];
let size = { width: 1280, height: 720 };

const onError = (e: ErrorEvent | PromiseRejectionEvent) => {
  const error = 'reason' in e ? e.reason : e.error;
  for (const l of errorListeners) l(error as Error);
};

// A page that closed took its observers with it. These are disconnected after
// the test, so show-every-check.ts doesn't go on opening groups in the next one.
let observers: MutationObserver[] = [];

function runInitScripts() {
  const Real = window.MutationObserver;
  window.MutationObserver = class extends Real {
    constructor(callback: MutationCallback) {
      super(callback);
      observers.push(this);
    }
  };
  try {
    for (const script of initScripts) script();
  } finally {
    window.MutationObserver = Real;
  }
}

async function mount(address: string) {
  const [path, hash] = address.split('#');
  await cleanup();
  // A row dwell still counting down reads nothing after a reload.
  detailsPrefetcher.leave();
  for (const main of document.querySelectorAll('body > main')) main.remove();
  resetDashboardRead();
  detailsCache.clear();
  // The check feed is one for the module, so it lives through a remount. A
  // reload starts it with no stream open.
  checkFeed.attach({ readyState: 0, addEventListener: () => {} });
  runInitScripts();
  // Inside a landmark, as the app's layout has it: axe's `region` rule asks.
  const target = document.body.appendChild(document.createElement('main'));
  if (path === '/') await render(Branches, { target });
  else if (path === '/audit-log.html') await render(AuditLog, { target });
  else if (path === '/settings.html') {
    history.replaceState(history.state, '', `#${hash}`);
    // The layout's dashboard read, answered with nothing to list.
    settleDashboardRead({
      generatedAt: new Date().toISOString(),
      forges: [],
      pullRequests: [],
      issues: [],
      repos: [],
      firstRefreshDone: true,
    } as never);
    await render(Settings, { target });
  } else if (path === '/insights.html') {
    // The layout's dashboard read, which the page only follows.
    settleDashboardRead(await (await fetch('/api/v1/dashboard')).json());
    await render(Insights, { target });
  } else if (path === '/issues.html') {
    await render(Dashboard, { target, props: { view: 'issues' } });
  } else {
    const view =
      path === '/bots.html'
        ? 'bots'
        : path === '/releases.html'
          ? 'releases'
          : 'pulls';
    const releasesBoard = view === 'releases' ? ReleasesBoard : undefined;
    await render(Dashboard, { target, props: { view, releasesBoard } });
  }
}

export const page = {
  getByRole: (role: string, options?: ByOptions) =>
    body().getByRole(role, options),
  getByLabel: (text: Name) => body().getByLabel(text),
  getByTestId: (id: string) => body().getByTestId(id),
  getByText: (text: Name, options?: { exact?: boolean }) =>
    body().getByText(text, options),
  // `html` is outside the body every other selector is looked for in.
  locator: (selector: string, options?: HasText) =>
    selector === 'html'
      ? new Locator(() => [document.documentElement], 'html')
      : selector === 'body'
        ? body()
        : body().locator(selector, options),
  async route(pattern: string | ((url: URL) => boolean), handler: Handler) {
    const matches: Matches =
      typeof pattern === 'string'
        ? (url) => glob(pattern).test(url)
        : (url) => pattern(new URL(url));
    routes.push({ pattern, matches, handler });
  },
  async unroute(pattern: string) {
    routes = routes.filter((r) => r.pattern !== pattern);
  },
  waitForResponse: (match: string | ((r: Answered) => boolean)) =>
    new Promise<Answered>((resolve) => {
      const matches =
        typeof match === 'string'
          ? (r: Answered) => glob(match).test(r.url())
          : match;
      responseWaits.push((r) => {
        if (matches(r)) resolve(r);
      });
    }),
  async addInitScript(script: () => void) {
    initScripts.push(script);
  },
  goto: mount,
  isClosed: () => false,
  async evaluate<A, R>(fn: (arg: A) => R, arg?: A): Promise<Awaited<R>> {
    return await fn(arg as A);
  },
  async setViewportSize(next: { width: number; height: number }) {
    size = next;
    await vpage.viewport(next.width, next.height);
  },
  async emulateMedia(features: {
    colorScheme?: string;
    forcedColors?: string;
    reducedMotion?: string;
  }) {
    const names = {
      colorScheme: 'prefers-color-scheme',
      forcedColors: 'forced-colors',
      reducedMotion: 'prefers-reduced-motion',
    } as const;
    for (const [key, value] of Object.entries(features))
      media[names[key as keyof typeof names]] = value;
    await cdp().send('Emulation.setEmulatedMedia', {
      features: Object.entries(media).map(([name, value]) => ({ name, value })),
    });
  },
  async addStyleTag({ content }: { content: string }) {
    const style = document.createElement('style');
    style.textContent = content;
    document.head.appendChild(style);
    styles.push(style);
  },
  on<E extends 'pageerror' | 'request'>(
    event: E,
    listener: (value: E extends 'request' ? Sent : Error) => void,
  ) {
    if (event === 'request') requestListeners.push(listener as never);
    else errorListeners.push(listener as never);
  },
  waitForTimeout: (ms: number) => new Promise((r) => setTimeout(r, ms)),
  clock: {
    async install() {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    },
    async runFor(ms: number) {
      await vi.advanceTimersByTimeAsync(ms);
    },
    // Jumps to `time`, firing what was due on the way, and stops the clock.
    async pauseAt(time: Date) {
      vi.setTimerTickMode('manual');
      await vi.advanceTimersByTimeAsync(time.getTime() - Date.now());
    },
    async fastForward(ms: number) {
      await vi.advanceTimersByTimeAsync(ms);
    },
  },
  click: (selector: string) => body().locator(selector).click(),
  selectOption: async (selector: string, value: string) =>
    vpage
      .elementLocator(await body().locator(selector).one())
      .selectOptions(value),
  keyboard,
  mouse,
};

export type Page = typeof page;

// A helper of tests/ is typed for Playwright's page. It only uses what this one
// has, so give it this page's type.
export const onHarness = <R extends unknown[], T>(
  helper: (page: never, ...rest: R) => T,
) => helper as unknown as (page: Page, ...rest: R) => T;

const context = {
  // Both names, always: the command grants what the tests ask for.
  async grantPermissions(_: string[]) {
    await (
      commands as unknown as { allowClipboard: () => Promise<void> }
    ).allowClipboard();
  },
};

// ---------------------------------------------------------------- expect

type Matcher = (els: HTMLElement[]) => { pass: boolean; actual: unknown };
type Timing = { timeout?: number };

// Playwright counts `aria-disabled` as disabled too.
const isDisabled = (el: Element) =>
  el.matches(':disabled') || el.closest('[aria-disabled="true"]') !== null;

function locatorMatchers(target: Locator, not: boolean) {
  const run = async (name: string, match: Matcher, options: Timing = {}) => {
    let last: unknown;
    await vexpect
      .poll(
        () => {
          const { pass, actual } = match(target.all() as HTMLElement[]);
          last = actual;
          return pass !== not;
        },
        { timeout: options.timeout ?? TIMEOUT },
      )
      .toBe(true)
      .catch(() => {
        throw new Error(
          `${target.label}: ${not ? 'not.' : ''}${name} failed, got ${JSON.stringify(last)}`,
        );
      });
  };
  // Strict, as in Playwright: two elements are a failure, none is "not yet".
  const single =
    (test: (el: HTMLElement) => boolean, read: (el: HTMLElement) => unknown) =>
    (els: HTMLElement[]) => {
      if (els.length > 1)
        throw new Error(`${target.label}: ${els.length} found`);
      const el = els[0];
      // Nothing there fails both ways round.
      if (!el) return { pass: not, actual: 'no element' };
      return { pass: test(el), actual: read(el) };
    };
  const text = (want: Name, whole: boolean, read = textOf) =>
    single((el) => {
      const got = read(el);
      if (want instanceof RegExp) return want.test(got);
      return whole ? got === squash(want) : got.includes(squash(want));
    }, read);
  // The rendered text, as Playwright's `useInnerText` reads it.
  // biome-ignore lint/performance/useDomNodeTextContent: that is the point
  const innerTextOf = (el: Element) => squash((el as HTMLElement).innerText);
  // One element for each entry, in order, as Playwright reads an array.
  const texts = (want: Name[]) => (els: HTMLElement[]) => {
    const got = els.map(textOf);
    const pass =
      got.length === want.length &&
      want.every((w, i) =>
        w instanceof RegExp ? w.test(got[i]) : got[i] === squash(w),
      );
    return { pass, actual: got };
  };
  const visible = (els: HTMLElement[]) => {
    if (els.length > 1) throw new Error(`${target.label}: ${els.length} found`);
    return { pass: els.length === 1 && isVisible(els[0]), actual: els.length };
  };

  return {
    toBeVisible: (o?: Timing) => run('toBeVisible', visible, o),
    toBeHidden: (o?: Timing) =>
      run(
        'toBeHidden',
        (els) => {
          const r = visible(els);
          return { pass: !r.pass, actual: r.actual };
        },
        o,
      ),
    toHaveText: (
      want: Name | Name[],
      o?: Timing & { useInnerText?: boolean },
    ) =>
      run(
        'toHaveText',
        Array.isArray(want)
          ? texts(want)
          : text(want, true, o?.useInnerText ? innerTextOf : textOf),
        o,
      ),
    toBeEnabled: (o?: Timing) =>
      run(
        'toBeEnabled',
        single((el) => !isDisabled(el), isDisabled),
        o,
      ),
    toBeDisabled: (o?: Timing) =>
      run('toBeDisabled', single(isDisabled, isDisabled), o),
    toContainText: (want: Name, o?: Timing) =>
      run('toContainText', text(want, false), o),
    toHaveCount: (n: number, o?: Timing) =>
      run(
        'toHaveCount',
        (els) => ({ pass: els.length === n, actual: els.length }),
        o,
      ),
    toHaveAttribute: (name: string, want?: Name, o?: Timing) =>
      run(
        'toHaveAttribute',
        single(
          (el) => {
            const got = el.getAttribute(name);
            if (got === null) return false;
            if (want === undefined) return true;
            return want instanceof RegExp ? want.test(got) : got === want;
          },
          (el) => el.getAttribute(name),
        ),
        o,
      ),
    async toHaveAccessibleName(want: Name) {
      const element = vexpect.element(await target.one(), { timeout: TIMEOUT });
      await (not ? element.not : element).toHaveAccessibleName(want);
    },
    async toHaveAccessibleDescription(want: Name) {
      const element = vexpect.element(await target.one(), { timeout: TIMEOUT });
      await (not ? element.not : element).toHaveAccessibleDescription(want);
    },
    toHaveValue: (want: string, o?: Timing) =>
      run(
        'toHaveValue',
        single(
          (el) => (el as HTMLTextAreaElement).value === want,
          (el) => (el as HTMLTextAreaElement).value,
        ),
        o,
      ),
    toBeFocused: (o?: Timing) =>
      run(
        'toBeFocused',
        single(
          (el) => document.activeElement === el,
          () => document.activeElement?.outerHTML.slice(0, 120),
        ),
        o,
      ),
    toBeChecked: (o?: Timing) =>
      run('toBeChecked', single(isChecked, isChecked), o),
    toBeAttached: (o?: Timing) =>
      run(
        'toBeAttached',
        single(
          (el) => el.isConnected,
          (el) => el.isConnected,
        ),
        o,
      ),
    toHaveCSS: (property: string, want: string, o?: Timing) =>
      run(
        'toHaveCSS',
        single(
          (el) => getComputedStyle(el).getPropertyValue(property) === want,
          (el) => getComputedStyle(el).getPropertyValue(property),
        ),
        o,
      ),
    toHaveClass: (want: RegExp, o?: Timing) =>
      run(
        'toHaveClass',
        single(
          (el) => want.test(el.className),
          (el) => el.className,
        ),
        o,
      ),
    async toBeInViewport({ ratio: atLeast }: { ratio?: number } = {}) {
      const el = await target.one();
      const ratio = await new Promise<number>((resolve) => {
        const observer = new IntersectionObserver(([entry]) => {
          observer.disconnect();
          resolve(entry.intersectionRatio);
        });
        observer.observe(el);
      });
      const inView = atLeast === undefined ? ratio > 0 : ratio >= atLeast;
      vexpect(inView, `${target.label} in the viewport`).toBe(!not);
    },
  };
}

type LocatorMatchers = ReturnType<typeof locatorMatchers>;

// `expect(fn).toPass()`: runs the block again until none of its checks fail.
type Retried = { toPass: () => Promise<void> };

export function expect(actual: () => Promise<void>): Retried;
export function expect(
  actual: Locator,
): LocatorMatchers & { not: LocatorMatchers };
export function expect<T>(
  actual: T,
  message?: string,
): ReturnType<typeof vexpect<T>>;
export function expect(actual: unknown, message?: string): unknown {
  if (actual instanceof Locator)
    return Object.assign(locatorMatchers(actual, false), {
      not: locatorMatchers(actual, true),
    });
  if (typeof actual === 'function')
    return Object.assign(vexpect(actual, message), {
      toPass: () =>
        vexpect
          .poll(() => actual().then(() => true), { timeout: 20_000 })
          .toBe(true),
    });
  return vexpect(actual, message);
}
expect.poll = <T>(fn: () => T, options: { message?: string } = {}) =>
  vexpect.poll(fn, { timeout: TIMEOUT, ...options });

// ---------------------------------------------------------------- axe

export class AxeBuilder {
  private selector: string | undefined;
  private tags: string[] | undefined;
  private rules: string[] | undefined;

  constructor(_: { page: Page }) {}

  include(selector: string) {
    this.selector = selector;
    return this;
  }

  withTags(tags: string[]) {
    this.tags = tags;
    return this;
  }

  withRules(rules: string[]) {
    this.rules = rules;
    return this;
  }

  async analyze() {
    const context = this.selector
      ? document.querySelector(this.selector)
      : document.body;
    vexpect(context, `axe context ${this.selector}`).not.toBeNull();
    const results = await axe.run(context as Element, {
      ...(this.tags ? { runOnly: { type: 'tag', values: this.tags } } : {}),
      ...(this.rules ? { runOnly: { type: 'rule', values: this.rules } } : {}),
    });
    // It looked at something, so it does not pass on nothing.
    vexpect(results.passes.length).toBeGreaterThan(0);
    return results;
  }
}

// ---------------------------------------------------------------- tests

type Fixtures = { page: Page; context: typeof context };

// A new object each test, as in Playwright: the helpers in tests/ keep what
// they set up on a page in a WeakMap keyed by it. A test and its
// `test.beforeEach` hooks get the same one.
let current: Fixtures;
beforeEach(() => {
  current = { page: { ...page }, context };
});

export const test = Object.assign(
  (
    name: string,
    fn: (fixtures: Fixtures) => Promise<unknown>,
    timeout = 30_000,
  ) =>
    vtest(name, { timeout }, async () => {
      await fn(current);
    }),
  {
    describe,
    beforeEach: (fn: (fixtures: Fixtures) => Promise<unknown>) =>
      beforeEach(async () => {
        await fn(current);
      }),
    step: (_name: string, body: () => Promise<void>) => body(),
    use({ hasTouch }: { hasTouch: boolean; isMobile: boolean }) {
      beforeEach(async () => {
        await cdp().send('Emulation.setTouchEmulationEnabled', {
          enabled: hasTouch,
        });
      });
    },
  },
);

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

beforeEach(async () => {
  clearState();
  teachShippedForges();
  window.fetch = stubFetch as typeof fetch;
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onError);
  size = { width: 1280, height: 720 };
  await vpage.viewport(size.width, size.height);
});

afterEach(async () => {
  await cleanup();
  // Its timer outlives the page, and would read in the next test before that
  // test has routed anything.
  detailsPrefetcher.leave();
  for (const main of document.querySelectorAll('body > main')) main.remove();
  vi.useRealTimers();
  for (const observer of observers) observer.disconnect();
  observers = [];
  window.removeEventListener('error', onError);
  window.removeEventListener('unhandledrejection', onError);
  window.fetch = realFetch;
  window.EventSource = realEventSource;
  // What the Settings page leaves on the address and the document.
  history.replaceState(history.state, '', window.location.pathname);
  document.documentElement.removeAttribute('data-theme');
  // What the tests replace. A reload put these back.
  Reflect.deleteProperty(navigator, 'clipboard');
  Reflect.deleteProperty(navigator.clipboard, 'write');
  Reflect.deleteProperty(navigator.clipboard, 'writeText');
  if (realExecCommand)
    Object.defineProperty(document, 'execCommand', realExecCommand);
  else Reflect.deleteProperty(document, 'execCommand');
  HTMLTextAreaElement.prototype.select = realSelect;
  for (const style of styles) style.remove();
  media = {};
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  resetDashboardRead();
  resetForgeCapabilities();
  detailsCache.clear();
  clearState();
  routes = [];
  initScripts = [];
  styles = [];
  requestListeners = [];
  responseWaits = [];
  errorListeners = [];
  const missed = unstubbed;
  unstubbed = [];
  vexpect(missed, 'requests with no stubbed answer').toEqual([]);
});
