// Stories run with no Go server behind them, so a component that reads
// /api/v1/... gets the answer a story hands it. Only fetch is replaced; the
// component code is the real one. Each story installs its own routes and gets
// the original fetch back when it is torn down.
export type MockRoute = {
  // Matched against the path and query of the request URL.
  match: RegExp;
  status?: number;
  body?: unknown;
  // Response headers, such as Retry-After.
  headers?: Record<string, string>;
  // Never answers, for a loading state.
  hang?: boolean;
  // Answers only once this settles, for a test that decides when.
  until?: Promise<unknown>;
  // Answers this much later, for a slow read.
  delayMs?: number;
  // Called with the request body each time the route answers.
  onCall?: (body: string) => void;
};

function requestUrl(input: RequestInfo | URL): URL {
  const raw =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  return new URL(raw, window.location.href);
}

function answerFrom(route: MockRoute): Promise<Response> {
  const answer =
    route.status === 204
      ? new Response(null, { status: 204 })
      : new Response(JSON.stringify(route.body ?? {}), {
          status: route.status ?? 200,
          headers: { 'Content-Type': 'application/json', ...route.headers },
        });
  const { until } = route;
  if (until) return until.then(() => answer);
  if (!route.delayMs) return Promise.resolve(answer);
  return new Promise<Response>((resolve) =>
    setTimeout(() => resolve(answer), route.delayMs),
  );
}

export function mockFetch(routes: MockRoute[]): () => void {
  const original = window.fetch;
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    const route = routes.find((r) => r.match.test(url.pathname + url.search));
    if (!route) return original(input, init);
    if (route.hang) return new Promise<Response>(() => {});
    route.onCall?.(typeof init?.body === 'string' ? init.body : '');
    return answerFrom(route);
  }) as typeof fetch;
  return () => {
    window.fetch = original;
  };
}
