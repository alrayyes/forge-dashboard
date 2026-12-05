import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { BrowserContext, Page, Request, Route } from '@playwright/test';
import { type Fetched, mockFromFulfill } from './mock-from-fulfill';
import {
  defaultSpecFile,
  loadSpec,
  SpecValidator,
  type Verdict,
} from './spec-validator';

// Every route.fulfill a spec makes for an /api/ path is checked against
// api/openapi.yaml (see docs/e2e-audit.md, "Mocks match the spec"). The check
// wraps page.route and context.route, so a spec needs nothing of its own.

export type Violation = Extract<Verdict, { kind: 'violation' }> & {
  url: string;
};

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

export function loadBaseline(): Record<string, string[]> {
  return JSON.parse(readFileSync(BASELINE_FILE, 'utf8'));
}

// Tests in one worker run one at a time, so one list is enough.
let observed: { violations: Violation[]; checked: number } = {
  violations: [],
  checked: 0,
};

export function startTest() {
  observed = { violations: [], checked: 0 };
}

export function finishTest() {
  return observed;
}

const patched = new WeakSet<object>();
const wrapped = new WeakMap<object, object>();

async function check(route: Route, opts: Record<string, unknown>) {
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
  observed.checked++;
  const verdict = specValidator().validate(mock);
  if (verdict.kind === 'violation') {
    observed.violations.push({ ...verdict, url: request.url() });
  }
}

function instrument(route: Route) {
  if (patched.has(route)) return;
  patched.add(route);
  const fulfill = route.fulfill.bind(route);
  route.fulfill = async (opts = {}) => {
    try {
      await check(route, opts as Record<string, unknown>);
    } catch (e) {
      // Never let the check break the mock it is watching.
      console.error('mock-spec check failed:', e);
    }
    return fulfill(opts);
  };
}

type Target = Page | BrowserContext;

function wrapRoutes(target: Target) {
  if (patched.has(target)) return;
  patched.add(target);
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
    wrapped.set(handler, inner);
    return route(url, inner, options);
  };
  (target as { unroute: unknown }).unroute = (
    url: unknown,
    handler?: unknown,
  ) =>
    unroute(
      url,
      handler ? (wrapped.get(handler as object) ?? handler) : handler,
    );
}

export function guardContext(context: BrowserContext) {
  if (patched.has(context)) return;
  wrapRoutes(context);
  for (const page of context.pages()) wrapRoutes(page);
  context.on('page', wrapRoutes);
}
