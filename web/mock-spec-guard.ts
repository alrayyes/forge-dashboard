// Every answer a component test mocks for an /api/ path is checked against
// api/openapi.yaml, with the validator the specs use for route.fulfill
// (tests/mock-spec). A test mocks by replacing window.fetch, so this wraps
// whatever is put there: by assignment, vi.stubGlobal or vi.spyOn. The
// browser's own fetch is never wrapped. vitest.setup.component.ts installs it
// and fails the test on a mismatch.
import { vi } from 'vitest';
import specText from '../api/openapi.yaml?raw';
import { mockFromFulfill } from '../tests/mock-spec/mock-from-fulfill';
import { parseSpec, SpecValidator } from '../tests/mock-spec/spec-validator';

export interface MockProblem {
  key: string;
  detail: string;
}

// Kept on window: the setup file and a test may load this module twice.
interface State {
  checks: Promise<Judge>[];
}
const holder = window as unknown as { mockSpecGuard?: State };

let validator: SpecValidator | undefined;
// A test may fake the timers; the guard's own wait has to keep running.
const realSetTimeout = window.setTimeout.bind(window);

type Judge = () => Promise<MockProblem[]>;

interface Answer {
  status?: number;
  ok?: boolean;
  headers?: Headers;
  clone?: () => Response;
  json?: () => Promise<unknown>;
  text?: () => Promise<string>;
}

// What a Response's body says, without clone(): a cloned body is teed, and the
// caller's body.cancel() then waits for the copy to be read, which hangs a
// page mid-test. So note what the caller reads, and read the rest afterwards.
function listen(answer: Response): () => Promise<string | undefined> {
  let seen: string | undefined;
  const text = answer.text.bind(answer);
  const json = answer.json.bind(answer);
  answer.text = async () => {
    seen = await text();
    return seen;
  };
  answer.json = async () => {
    try {
      const value = await json();
      // Now, before the caller can change it.
      seen = JSON.stringify(value);
      return value;
    } catch (error) {
      seen = 'json() rejected';
      throw error;
    }
  };
  // A body the caller read some other way, as a stream, is left unchecked.
  return async () => seen ?? (answer.bodyUsed ? undefined : text());
}

// Reads the answer now, and gives back the check to run once the test is over:
// loading and compiling the spec blocks the page for long enough to change the
// order a test sees things happen in.
async function read(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  answer: Answer,
): Promise<Judge> {
  const nothing: Judge = async () => [];
  const request = input instanceof Request ? input : undefined;
  const url = new URL(request?.url ?? String(input), location.href);
  if (url.origin !== location.origin || !url.pathname.startsWith('/api/'))
    return nothing;
  // A stand-in that says only "not ok" has no status to look up.
  const status = answer.status ?? (answer.ok === false ? undefined : 200);
  // A 5xx is a fault a test injects; any proxy may send any body for one.
  if (status === undefined || status >= 500) return nothing;
  const contentType = answer.headers?.get?.('content-type') ?? undefined;
  let json: unknown;
  let text: () => Promise<string | undefined> = async () => undefined;
  if (answer instanceof Response) {
    text = listen(answer);
  } else if (answer.json) {
    json = await answer.json().catch(() => undefined);
    if (json === undefined) text = async () => 'json() rejected';
  } else if (answer.text) {
    const body = await answer.text();
    text = async () => body;
  }
  return async () => {
    let body: string | undefined;
    try {
      body = await text();
    } catch {
      return []; // Aborted: nothing left to check.
    }
    // Read as a stream: there is no body here to judge.
    if (body === undefined && answer instanceof Response && answer.bodyUsed)
      return [];
    const mock = mockFromFulfill(
      {
        method: init?.method ?? request?.method ?? 'GET',
        url: url.href,
      },
      { status, contentType, body, json },
    );
    if (!mock) return [];
    validator ??= new SpecValidator(parseSpec(specText));
    const verdict = validator.validate(mock);
    if (verdict.kind !== 'violation') return [];
    if (status !== 404) return verdict.problems;
    // A catch-all's 404 says "not mocked", and which test a background read
    // lands in depends on timing. So a 404 is held only to a schema the spec
    // gives it, and an empty object is let through even there.
    const said = body ?? JSON.stringify(json);
    if (said === '{}') return [];
    return verdict.problems.filter((p) => p.key.includes(' 404 schema '));
  };
}

// The problems of every answer mocked since the last call.
export async function takeProblems(): Promise<MockProblem[]> {
  const checks = holder.mockSpecGuard?.checks.splice(0) ?? [];
  const all = await Promise.all(
    checks.map(async (read) => {
      // A body that never ends is not waited for.
      const late = new Promise<MockProblem[]>((done) =>
        realSetTimeout(() => done([]), 5000),
      );
      return Promise.race([read.then((judge) => judge()), late]);
    }),
  );
  return all.flat();
}

export function installMockSpecGuard(): void {
  if (holder.mockSpecGuard) return;
  const state: State = { checks: [] };
  holder.mockSpecGuard = state;

  const wrapped = new WeakSet<object>([window.fetch]);
  const wrap = (mock: typeof fetch): typeof fetch => {
    if (typeof mock !== 'function' || wrapped.has(mock)) return mock;
    // A proxy, so a vi.fn() put here still answers to its own matchers.
    const proxy = new Proxy(mock, {
      apply(target, self, args: Parameters<typeof fetch>) {
        const out: unknown = Reflect.apply(target, self, args);
        const later = out as Promise<Answer> | undefined;
        const look = (answer: Answer) => {
          state.checks.push(read(args[0], args[1], answer));
        };
        if (typeof later?.then === 'function') later.then(look, () => {});
        else if (out) look(out as Answer);
        return out as ReturnType<typeof fetch>;
      },
    });
    wrapped.add(proxy);
    return proxy;
  };

  let current = window.fetch;
  Object.defineProperty(window, 'fetch', {
    configurable: true,
    enumerable: true,
    get: () => current,
    set: (next: typeof fetch) => {
      current = wrap(next);
    },
  });

  // vi.stubGlobal and vi.spyOn redefine the property instead of assigning it,
  // so each is given fetch its own way.
  const stubGlobal = vi.stubGlobal.bind(vi);
  vi.stubGlobal = (name, value) =>
    stubGlobal(name, name === 'fetch' ? wrap(value as typeof fetch) : value);
  // A spy redefines what it spied on, both to install and to restore: hand it
  // a stand-in that turns each into an assignment to window.fetch.
  const standIn = new Proxy({ fetch: current } as { fetch: typeof fetch }, {
    getOwnPropertyDescriptor: () => ({
      configurable: true,
      enumerable: true,
      writable: true,
      value: window.fetch,
    }),
    get: () => window.fetch,
    defineProperty: (_, __, descriptor) => {
      window.fetch = descriptor.value;
      return true;
    },
  });
  const spyOn = vi.spyOn.bind(vi) as (...args: unknown[]) => unknown;
  vi.spyOn = ((target: unknown, name: unknown, ...rest: unknown[]) =>
    spyOn(
      target === window && name === 'fetch' ? standIn : target,
      name,
      ...rest,
    )) as typeof vi.spyOn;
}
