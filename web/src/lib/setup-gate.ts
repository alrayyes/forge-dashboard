import type { Unchecked } from './data/api.js';
import { isLinked, parseSetupQuery, readSetupFacts } from './setup';

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

function nonEmpty(v: unknown): boolean {
  return typeof v === 'string' && v.trim() !== '';
}

// Whether the query says how a sign-in or an App creation ended.
function hasWayBack(search: string): boolean {
  const { error, installRequested } = parseSetupQuery(search);
  const query = new URLSearchParams(search);
  return Boolean(
    error || installRequested || query.has('webhook') || query.has('revoke'),
  );
}

// Whether the signed-in board has nothing to show, so every page should send
// the person to /setup. It says no whenever it is unsure: an answer that is
// not the setup facts, a failed request (setup or settings), or a board that
// still reads a token, username or installation saved before the OAuth
// sign-in. None of those lock an owner out of a board that works.
//
// Settings can connect a forge itself, so it keeps a person who is partway
// through that:
//
// - back from a failed or pending sign-in (`at.search`);
// - back from creating an App, with a notice about its webhook (`webhook`) or
//   the replaced app's grant (`revoke`);
// - signed in with the app still to install;
// - on a server with no app at all, where Settings is the only place to create
//   one (#5988).
//
// This is a convenience, not a server rule: it runs in the browser after the
// first paint, and a page opened directly still loads. The server only gates
// /setup itself behind a session.
export async function boardNeedsSetup(
  fetcher: Fetcher,
  at?: { pathname: string; search: string },
): Promise<boolean> {
  const onSettings = /^\/settings(\.html)?$/.test(at?.pathname ?? '');
  if (onSettings && hasWayBack(at?.search ?? '')) return false;
  try {
    const res = await fetcher('/api/v1/setup', {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return false;
    const facts = readSetupFacts(await res.json());
    if (!facts || isLinked(facts)) return false;
    if (onSettings && (facts.github.authorized || !facts.github.configured)) {
      return false;
    }
    const settings = await fetcher('/api/v1/settings', {
      headers: { Accept: 'application/json' },
    });
    if (!settings.ok) return false;
    const s = (await settings.json()) as Unchecked<'SettingsResponse'>;
    return !(
      s.githubTokenSet === true ||
      s.forgejoTokenSet === true ||
      nonEmpty(s.githubUsername) ||
      nonEmpty(s.forgejoUsername) ||
      Number(s.githubAppInstallationId) > 0
    );
  } catch {
    return false;
  }
}
