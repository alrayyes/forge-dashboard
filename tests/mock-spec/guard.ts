import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { BrowserContext, Page, Request, Route } from '@playwright/test';
import { type Fetched, mockFromFulfill } from './mock-from-fulfill';
import { defaultSpecFile, loadSpec } from './spec-file';
import { SpecValidator } from './spec-validator';

// Every route.fulfill a spec makes for an /api/ path is checked against
// api/openapi.yaml (see docs/e2e-audit.md, "Mocks match the spec"). The check
// wraps page.route and context.route, so a spec needs nothing of its own.

export interface Problem {
  key: string;
  detail: string;
  url: string;
}

const root = path.join(__dirname, '..', '..');
export const BASELINE_FILE = path.join(
  root,
  'tests',
  'mock-spec-baseline.json',
);

let validator: SpecValidator | undefined;
function specValidator(): SpecValidator {
  validator ??= new SpecValidator(loadSpec(defaultSpecFile()));
  return validator;
}

let baseline: Record<string, string[]> | undefined;
export function loadBaseline(): Record<string, string[]> {
  baseline ??= JSON.parse(readFileSync(BASELINE_FILE, 'utf8'));
  return baseline as Record<string, string[]>;
}

// Tests in one worker run one at a time, but a mock can be fulfilled after its
// test ended. So each request keeps the list of the test that was running when
// it arrived, and a late answer can't land on the next one.
interface Observed {
  problems: Problem[];
  checked: number;
  // Responses the check threw on and so left unchecked.
  errors: number;
}
let observed: Observed = { problems: [], checked: 0, errors: 0 };

export function startTest() {
  observed = { problems: [], checked: 0, errors: 0 };
}

export function finishTest(): Observed {
  return observed;
}

// The problems a spec file may not have: everything not in its baseline.
export function freshProblems(
  problems: Problem[],
  allowed: readonly string[] = [],
): Problem[] {
  const ok = new Set(allowed);
  const seen = new Map<string, Problem>();
  for (const p of problems) {
    if (!ok.has(p.key) && !seen.has(p.key)) seen.set(p.key, p);
  }
  return [...seen.values()];
}

export function failureMessage(fresh: Problem[]): string {
  const lines = fresh.map((p) => `  ${p.key}\n    ${p.detail}`);
  return (
    `A mock does not match api/openapi.yaml:\n${lines.join('\n')}\n` +
    'Fix the mock, or the spec if the API is meant to change.'
  );
}

const patched = new WeakSet<object>();

// What the guard needs of a Playwright Route; tests pass a fake.
export interface RouteLike {
  request(): { method(): string; url(): string };
}

export async function checkFulfill(
  route: RouteLike,
  opts: Record<string, unknown>,
  into: Observed = observed,
) {
  const request = route.request();
  const response = opts.response as
    | {
        status(): number;
        headers(): Record<string, string>;
        text(): Promise<string>;
      }
    | undefined;
  let fetched: Fetched | undefined;
  let given = opts;
  if (response) {
    fetched = { headers: response.headers(), text: await response.text() };
    given = { ...opts, response: { status: response.status() } };
  }
  const mock = mockFromFulfill(
    { method: request.method(), url: request.url() },
    given,
    fetched,
  );
  // A 5xx is a fault a spec injects; any proxy may send any body for one.
  if (!mock || mock.status >= 500) return;
  into.checked++;
  const verdict = specValidator().validate(mock);
  if (verdict.kind === 'violation') {
    for (const p of verdict.problems) {
      into.problems.push({ ...p, url: request.url() });
    }
  }
}

function instrument(route: Route) {
  if (patched.has(route)) return;
  patched.add(route);
  const owner = observed;
  const fulfill = route.fulfill.bind(route);
  route.fulfill = async (opts = {}) => {
    try {
      await checkFulfill(route, opts as Record<string, unknown>, owner);
    } catch (e) {
      // Never let the check break the mock it is watching; the test carries
      // a mock-spec-error annotation instead (tests/validated-playwright.ts).
      owner.errors++;
      console.error('mock-spec check failed:', e);
    }
    return fulfill(opts);
  };
}

type Target = Page | BrowserContext;

interface Registered {
  url: unknown;
  inner: unknown;
}

// What each target registered, per handler, so unroute(url, handler) removes
// the wrapper made for that url on that target and no other.
const registered = new WeakMap<object, Map<unknown, Registered[]>>();

function wrapRoutes(target: Target) {
  if (patched.has(target)) return;
  patched.add(target);
  const mine = new Map<unknown, Registered[]>();
  registered.set(target, mine);
  const route = target.route.bind(target) as (
    ...a: unknown[]
  ) => Promise<unknown>;
  const unroute = target.unroute.bind(target) as (
    ...a: unknown[]
  ) => Promise<unknown>;
  (target as { route: unknown }).route = (
    url: unknown,
    handler: (route: Route, request: Request) => unknown,
    options?: unknown,
  ) => {
    const inner = (r: Route, req: Request) => {
      instrument(r);
      return handler(r, req);
    };
    mine.set(handler, [...(mine.get(handler) ?? []), { url, inner }]);
    return route(url, inner, options);
  };
  (target as { unroute: unknown }).unroute = async (
    url: unknown,
    handler?: unknown,
  ) => {
    if (!handler) return unroute(url, handler);
    const all = mine.get(handler) ?? [];
    const hits = all.filter((r) => r.url === url);
    if (hits.length === 0) return unroute(url, handler);
    mine.set(
      handler,
      all.filter((r) => !hits.includes(r)),
    );
    await Promise.all(hits.map((r) => unroute(url, r.inner)));
  };
}

export function guardContext(context: BrowserContext) {
  if (patched.has(context)) return;
  wrapRoutes(context);
  for (const page of context.pages()) wrapRoutes(page);
  context.on('page', wrapRoutes);
}
