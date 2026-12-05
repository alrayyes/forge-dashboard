// Creating the GitHub App with GitHub's manifest flow (#5342). The server
// builds the manifest and a one-hour state (POST .../github/app/manifest); the
// browser posts them to GitHub in the same tab, and GitHub sends it back to the
// server, which saves the app and returns here. The server states facts and
// this decides the wording. No secret passes through the browser: the manifest
// holds addresses and permissions only.
type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const START_URL = '/api/v1/connections/github/app/manifest';

export type OwnerKind = 'account' | 'organization';

// GitHub logins: letters, numbers and single hyphens, not at either end, 39
// characters at most.
const LOGIN = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;

// The empty string when the choice can be sent.
export function checkOwner(kind: OwnerKind, value: string): string {
  if (kind === 'account') return '';
  const owner = value.trim();
  if (!owner) {
    return 'Enter the organization that should own the app, or choose my account.';
  }
  if (owner.length > 39 || !LOGIN.test(owner)) {
    return 'That is not an organization name. It has letters, numbers and single hyphens, up to 39 characters, with no hyphen at either end.';
  }
  return '';
}

export type WebhookChoice = {
  checked: boolean;
  disabled: boolean;
  reason: string;
};

// Instant updates need GitHub to reach the board, so the box is on only for a
// public address. Everything else about creating the app works without it.
export function webhookChoice(publicAddress: boolean): WebhookChoice {
  return publicAddress
    ? { checked: true, disabled: false, reason: '' }
    : {
        checked: false,
        disabled: true,
        reason:
          "This board's address is one GitHub can't reach, so instant updates are off. The board checks for changes on its own schedule instead. Everything else works.",
      };
}

// What the app asks GitHub for, as the manifest states it.
export function manifestPermissions(): string[] {
  return [
    'Read and write: repository contents, issues, pull requests, webhooks, Actions and workflows.',
    'Read only: checks, commit statuses, repository administration, vulnerability alerts and metadata.',
    'Nothing on your account or organization, and no events unless instant updates are on.',
  ];
}

export type ManifestStart = {
  postUrl: string;
  manifest: Record<string, unknown>;
  expiresAt: string;
};

export type StartResult =
  | { kind: 'started'; start: ManifestStart }
  | { kind: 'failed'; message: string; field?: 'owner' }
  | { kind: 'signed-out' };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const NOTHING = 'Nothing was changed on GitHub.';

// The browser only ever posts to GitHub's own page.
const isGitHubPost = (v: unknown): v is string => {
  if (typeof v !== 'string') return false;
  try {
    const url = new URL(v);
    return url.origin === 'https://github.com';
  } catch {
    return false;
  }
};

export async function startManifest(
  choice: { owner: string; webhook: boolean },
  fetcher: Fetcher = fetch,
): Promise<StartResult> {
  const owner = choice.owner.trim();
  const body = {
    ...(owner ? { owner } : {}),
    webhook: choice.webhook,
    returnTo: 'settings',
  };
  let res: Response;
  try {
    res = await fetcher(START_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return {
      kind: 'failed',
      message: `The board could not be reached. ${NOTHING} Try again.`,
    };
  }
  if (res.status === 401) return { kind: 'signed-out' };
  if (res.status === 409) {
    return {
      kind: 'failed',
      message: `This board can't create the app yet: it has no encryption key to keep the app's secrets with. ${NOTHING} Set the key in the server's configuration, then try again.`,
    };
  }
  if (res.status === 400) {
    return {
      kind: 'failed',
      field: 'owner',
      message: `GitHub would not accept that owner. ${NOTHING} Check the organization name.`,
    };
  }
  if (!res.ok) {
    return {
      kind: 'failed',
      message: `The board could not prepare the app. ${NOTHING} Try again.`,
    };
  }
  const answer: unknown = await res.json().catch(() => null);
  if (
    !isObject(answer) ||
    !isGitHubPost(answer.postUrl) ||
    !isObject(answer.manifest)
  ) {
    return {
      kind: 'failed',
      message: `The board's answer was not one this page can send to GitHub. ${NOTHING} Try again.`,
    };
  }
  return {
    kind: 'started',
    start: {
      postUrl: answer.postUrl,
      manifest: answer.manifest,
      expiresAt: typeof answer.expiresAt === 'string' ? answer.expiresAt : '',
    },
  };
}

// Leaves for GitHub in this tab: a hidden form with one field, `manifest`, as
// GitHub documents. Made here and not in the page because the card sits inside
// the settings form, and forms don't nest.
export function postManifest(
  start: ManifestStart,
  doc: Document = document,
): void {
  const form = doc.createElement('form');
  form.method = 'post';
  form.action = start.postUrl;
  form.hidden = true;
  const field = doc.createElement('input');
  field.type = 'hidden';
  field.name = 'manifest';
  field.value = JSON.stringify(start.manifest);
  form.append(field);
  doc.body.append(form);
  try {
    form.submit();
  } finally {
    form.remove();
  }
}

export type AppReturn = {
  // What went wrong with creating the app, in words; '' when nothing did or
  // when the error is not this card's.
  message: string;
  // The app was saved but GitHub's webhook could not be set.
  webhookNotSet: boolean;
  // This card has said what the error means, so the sign-in must not say it
  // again in other words.
  claims: boolean;
};

const WORDS = {
  app_creation_failed:
    "GitHub did not create the app, so nothing was saved. Start again with Create a GitHub App. If it keeps failing, check that the board's address is right.",
  apply_failed:
    'The app was created and saved, but the board could not switch to it at once, and it may already be in use. Check which app is shown here, then repeat Create a GitHub App if it is not.',
} as const;

// The app flow's own codes, always this card's. Until the server sends them,
// it reuses the sign-in's `save_failed` and `invalid_state`, which are this
// flow's only when no app is in effect (WORDS_NO_APP below).
const OWN = {
  app_save_failed:
    'GitHub created the app but the board could not save it, so the board holds nothing. Delete the app on GitHub (its settings page has a Delete button), then start again with Create a GitHub App.',
  app_invalid_state:
    'That attempt expired or was not started here, so nothing was saved. Start again with Create a GitHub App, and finish on GitHub within one hour.',
} as const;

const WORDS_NO_APP = {
  save_failed: OWN.app_save_failed,
  invalid_state: OWN.app_invalid_state,
} as const;

export function appReturn(search: string, appInEffect: boolean): AppReturn {
  const params = new URLSearchParams(search);
  const webhookNotSet = params.get('webhook') === 'not_set';
  const none = { message: '', webhookNotSet, claims: false };
  if (params.get('forge') === 'forgejo') return none;
  const code = params.get('error') ?? '';
  const own = { ...WORDS, ...OWN };
  if (Object.hasOwn(own, code)) {
    return {
      message: own[code as keyof typeof own],
      webhookNotSet,
      claims: true,
    };
  }
  if (!appInEffect && Object.hasOwn(WORDS_NO_APP, code)) {
    return {
      message: WORDS_NO_APP[code as keyof typeof WORDS_NO_APP],
      webhookNotSet,
      claims: true,
    };
  }
  return none;
}
