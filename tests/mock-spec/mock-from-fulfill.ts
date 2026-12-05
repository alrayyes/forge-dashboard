import type { Mock } from './spec-validator';

// What route.fulfill() was given, as far as a spec check cares. `fetched` is
// the body and headers of opts.response (a route.fetch() result), read by the
// caller because that takes a round trip.
export interface FulfillOptions {
  status?: number;
  contentType?: string;
  headers?: Record<string, string>;
  json?: unknown;
  body?: string | Buffer;
  response?: { status: number };
}

export interface Fetched {
  headers: Record<string, string>;
  text: string;
}

function headerOf(
  headers: Record<string, string> | undefined,
  name: string,
): string | undefined {
  const hit = Object.keys(headers ?? {}).find((k) => k.toLowerCase() === name);
  return hit ? headers?.[hit] : undefined;
}

// Returns undefined for a response the spec check has no opinion on: an
// image, an event stream, or a path outside /api/.
export function mockFromFulfill(
  request: { method: string; url: string },
  opts: FulfillOptions,
  fetched?: Fetched,
): Mock | undefined {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith('/api/')) return undefined;
  const status = opts.status ?? opts.response?.status ?? 200;
  const contentType =
    opts.contentType ??
    headerOf(opts.headers, 'content-type') ??
    headerOf(fetched?.headers, 'content-type') ??
    (opts.json !== undefined ? 'application/json' : undefined);
  const base = { method: request.method, path: pathname, status, contentType };
  if (
    contentType?.includes('event-stream') ||
    contentType?.startsWith('image/')
  )
    return undefined;
  if (opts.json !== undefined) {
    return { ...base, body: opts.json, hasBody: true };
  }
  const raw =
    opts.body !== undefined ? opts.body.toString() : (fetched?.text ?? '');
  if (raw === '') return { ...base, hasBody: false };
  try {
    return { ...base, body: JSON.parse(raw), hasBody: true };
  } catch {
    return { ...base, body: raw, hasBody: true };
  }
}
