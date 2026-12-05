// The GitHub App card on Settings → Connections (#5341): which app the board
// uses, and removing the one saved in the board. The server states facts
// (GET and DELETE /api/v1/connections/github/app) and this decides the
// wording. Anything it does not recognise renders nothing rather than a guess.
type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const URL_PATH = '/api/v1/connections/github/app';

export type AppSource = 'saved' | 'server' | '';

export type AppView = {
  // Never empty: the name, else the slug, else the App ID.
  name: string;
  // '' when the server named a source this page does not know.
  source: AppSource;
  // '' when unknown, or when it is not an https link.
  settingsUrl: string;
  // What the person may do to a saved app; null for anything else.
  remove: {
    label: 'Reset to default' | 'Remove saved app';
    fallback: string | null;
  } | null;
};

export type CardView = {
  app: AppView | null;
  // A saved app exists that this server can't open.
  unreadable: boolean;
  // The server can keep an app's secrets (it has an ENCRYPTION_KEY).
  canSave: boolean;
  // GitHub can reach the board, which instant updates need.
  publicAddress: boolean;
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const text = (v: unknown) => (typeof v === 'string' ? v : '');

function nameOf(name: unknown, slug: unknown, appId: number): string {
  return text(name) || text(slug) || `App ID ${appId}`;
}

// Only a link to a web page is offered, whatever the server sent.
function httpsOnly(v: unknown): string {
  const raw = text(v);
  try {
    return new URL(raw).protocol === 'https:' ? raw : '';
  } catch {
    return '';
  }
}

function appOf(raw: unknown): AppView | null {
  if (!isObject(raw) || typeof raw.appId !== 'number') return null;
  const source: AppSource =
    raw.source === 'saved' || raw.source === 'server' ? raw.source : '';
  let remove: AppView['remove'] = null;
  if (source === 'saved') {
    const fallback = isObject(raw.fallback)
      ? nameOf(raw.fallback.name, '', Number(raw.fallback.appId))
      : null;
    remove = {
      label: fallback ? 'Reset to default' : 'Remove saved app',
      fallback,
    };
  }
  return {
    name: nameOf(raw.name, raw.slug, raw.appId),
    source,
    settingsUrl: httpsOnly(raw.settingsUrl),
    remove,
  };
}

// What to draw from a GitHubAppStatus, or null when it is not one.
export function viewOf(body: unknown): CardView | null {
  if (!isObject(body) || typeof body.savedUnreadable !== 'boolean') return null;
  if (body.app !== null && !isObject(body.app)) return null;
  const app = body.app === null ? null : appOf(body.app);
  // An app that is there but has no ID is not one to show.
  if (body.app !== null && app === null) return null;
  return {
    app,
    unreadable: body.savedUnreadable,
    canSave: body.canSave === true,
    publicAddress: body.publicAddress === true,
  };
}

export type ReadResult =
  | { kind: 'read'; view: CardView }
  | { kind: 'failed' }
  | { kind: 'signed-out' };

export async function readGitHubApp(
  fetcher: Fetcher = fetch,
): Promise<ReadResult> {
  try {
    const res = await fetcher(URL_PATH, {
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401) return { kind: 'signed-out' };
    if (!res.ok) return { kind: 'failed' };
    const view = viewOf(await res.json());
    return view ? { kind: 'read', view } : { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}

// What happened to the sign-in the removed app had granted. 'not-tried' covers
// a null and any value this page does not know.
export type Revocation = 'revoked' | 'not-revoked' | 'not-tried';

export type RemoveResult =
  | {
      kind: 'removed';
      view: CardView;
      signInRemoved: boolean;
      revoked: Revocation;
    }
  | { kind: 'failed'; message: string }
  | { kind: 'signed-out' };

// No timeout of its own, as disconnecting has none: giving up would not stop
// the server.
export async function removeGitHubApp(
  fetcher: Fetcher = fetch,
): Promise<RemoveResult> {
  let res: Response | null = null;
  try {
    res = await fetcher(URL_PATH, {
      method: 'DELETE',
      credentials: 'same-origin',
    });
  } catch {
    // The answer was lost, which says nothing about what the server did.
  }
  if (res?.status === 401) return { kind: 'signed-out' };
  if (res?.ok) {
    const body: unknown = await res.json().catch(() => null);
    const view = isObject(body) ? viewOf(body.status) : null;
    if (view && isObject(body)) {
      return {
        kind: 'removed',
        view,
        signInRemoved: body.signInRemoved === true,
        revoked:
          body.revoked === true
            ? 'revoked'
            : body.revoked === false
              ? 'not-revoked'
              : 'not-tried',
      };
    }
  }
  const refused =
    res !== null && res.status >= 400 && ![502, 503, 504].includes(res.status);
  return {
    kind: 'failed',
    message: refused
      ? 'Could not remove the saved app. Try again.'
      : 'It is unknown whether the saved app was removed. Reload the page to see.',
  };
}

// The line announced after a removal. The sign-in is mentioned only when one
// was linked and removed.
export function removedNotice(
  result: { signInRemoved: boolean; revoked: Revocation },
  reset: boolean,
): string {
  const base = reset ? "Reset to the server's app." : 'Removed the saved app.';
  if (!result.signInRemoved) return base;
  const signIn = 'The GitHub sign-in it was linked to was removed';
  if (result.revoked === 'revoked') {
    return `${base} ${signIn}, and GitHub revoked its access.`;
  }
  if (result.revoked === 'not-revoked') {
    return `${base} ${signIn}, but GitHub did not confirm it revoked the access. Revoke it in your GitHub settings.`;
  }
  return `${base} ${signIn}. GitHub was not asked to revoke the access, so revoke it in your GitHub settings.`;
}

export type Confirmation = {
  heading: string;
  paragraphs: string[];
  confirm: string;
  busy: string;
};

// What removing the saved app loses and keeps. The name is null when the saved
// app can't be opened, so it has none to give.
export type RemoveTarget = { name: string | null; fallback: string | null };

export function removeConfirmation(app: RemoveTarget): Confirmation {
  const applies = 'The change applies at once.';
  const stays = app.name
    ? `${app.name} stays on GitHub, installed. Delete it there if you no longer want it.`
    : 'The app stays on GitHub, installed. Delete it there if you no longer want it.';
  const fallback = app.fallback;
  if (fallback) {
    return {
      heading: `Reset to ${fallback}?`,
      paragraphs: [
        `The board goes back to ${fallback}, from the server's configuration. It forgets the app saved here, including its secrets. A saved token and username stay.`,
        applies,
        stays,
      ],
      confirm: 'Confirm reset',
      busy: 'Resetting…',
    };
  }
  return {
    heading: app.name ? `Remove ${app.name}?` : 'Remove the saved app?',
    paragraphs: [
      `The board forgets the ${app.name ? 'app' : 'saved app'}, including its secrets. This server has no other app to go back to. A saved token and username stay.`,
      applies,
      stays,
    ],
    confirm: 'Confirm removal',
    busy: 'Removing…',
  };
}
