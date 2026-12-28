// The three requests of replacing the GitHub App
// (.../connections/github/app/replacement).
import type { Unchecked } from '#lib/data/api.js';
import { type CardView, viewOf } from './github-app';

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const URL_PATH = '/api/v1/connections/github/app/replacement';

export type ReplaceResult =
  | { kind: 'ok'; view: CardView }
  // GitHub still has the old app.
  | { kind: 'exists' }
  // GitHub could not be asked.
  | { kind: 'unreachable' }
  // GitHub sign-in is the only way in.
  | { kind: 'refused' }
  | { kind: 'failed' }
  | { kind: 'signed-out' };

const REFUSALS: Record<string, ReplaceResult['kind']> = {
  old_app_exists: 'exists',
  github_unreachable: 'unreachable',
  last_way_in: 'refused',
};

async function refusal(res: Response): Promise<ReplaceResult> {
  const body: Unchecked<'Error'> | null = await res.json().catch(() => null);
  const code = typeof body?.code === 'string' ? body.code : '';
  const kind = Object.hasOwn(REFUSALS, code) ? REFUSALS[code] : 'failed';
  return { kind } as ReplaceResult;
}

// No timeout of its own: giving up would not stop the server.
async function send(
  url: string,
  method: 'POST' | 'DELETE',
  statusOf: (body: unknown) => unknown,
  fetcher: Fetcher,
): Promise<ReplaceResult> {
  let res: Response;
  try {
    res = await fetcher(url, { method, credentials: 'same-origin' });
  } catch {
    return { kind: 'unreachable' };
  }
  if (res.status === 401) return { kind: 'signed-out' };
  if (!res.ok) return refusal(res);
  const view = viewOf(statusOf(await res.json().catch(() => null)));
  return view ? { kind: 'ok', view } : { kind: 'failed' };
}

const itself = (body: unknown) => body;

export const startReplacement = (fetcher: Fetcher = fetch) =>
  send(URL_PATH, 'POST', itself, fetcher);

export const cancelReplacement = (fetcher: Fetcher = fetch) =>
  send(URL_PATH, 'DELETE', itself, fetcher);

export const checkReplacement = (fetcher: Fetcher = fetch) =>
  send(
    `${URL_PATH}/check`,
    'POST',
    (body) => (body as Unchecked<'GitHubAppChange'> | null)?.status,
    fetcher,
  );
