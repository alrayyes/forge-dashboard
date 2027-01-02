// Replacing the GitHub App: the owner deletes the old one on GitHub, the board
// checks it is gone, and a new one is created through the manifest flow. This
// reads what the server says of an unfinished replacement and words it. The
// requests are in replacement-api.ts.
import type { Unchecked } from '#lib/data/api.js';
import { type TabStorage, tabStorage } from '#lib/data/tab-storage.js';

export type Replacement = {
  oldAppGone: boolean;
  // GitHub answers as if it has no such app, and the check has not yet run.
  oldAppMissing: boolean;
  // '' when GitHub gave none.
  owner: string;
  organization: boolean;
  // The old app's Advanced page and the owner's list of apps; '' when not an
  // https link.
  deleteUrl: string;
  appsUrl: string;
};

const httpsOnly = (v: unknown): string =>
  typeof v === 'string' && v.startsWith('https://') ? v : '';

export function replacementOf(raw: unknown): Replacement | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Unchecked<'GitHubAppReplacement'>;
  if (typeof r.oldAppGone !== 'boolean') return null;
  return {
    oldAppGone: r.oldAppGone,
    oldAppMissing: r.oldAppMissing === true,
    owner: typeof r.owner === 'string' ? r.owner : '',
    organization: r.ownerType === 'Organization',
    deleteUrl: httpsOnly(r.deleteUrl),
    appsUrl: httpsOnly(r.appsUrl),
  };
}

// The old app is off GitHub, whether or not the board has recorded it yet.
export const offGitHub = (r: Replacement | null | undefined): boolean =>
  !!r && (r.oldAppGone || r.oldAppMissing);

export const goneSentence = (name: string) =>
  `${name} is gone from GitHub. If it still shows under Authorized GitHub Apps in your GitHub settings, revoke it there.`;

export const replacedNotice = (old: string, next: string) =>
  `Replaced ${old} with ${next}. ${goneSentence(old)}`;

// Removing the saved app once the old one is gone from GitHub.
export function goneRemoveConfirmation(name: string) {
  return {
    heading: `Remove ${name}?`,
    paragraphs: [
      'The board forgets the app, including its secrets, and has no GitHub App until you add one.',
      'The replacement ends here.',
    ],
    confirm: 'Confirm removal',
    busy: 'Removing…',
  };
}

// How GitHub's way back ended, worded for a replacement; null for the endings
// the card already words.
export function replacementReturn(
  search: string,
): { message: string; deleteNewApp: boolean } | null {
  const params = new URLSearchParams(search);
  if (params.get('forge') === 'forgejo') return null;
  switch (params.get('error')) {
    case 'app_creation_failed':
      return {
        message: 'GitHub did not create the new app, so nothing was saved.',
        deleteNewApp: false,
      };
    case 'app_save_failed':
      return {
        message:
          'GitHub created the new app, but the board could not save it. Delete the new one on GitHub, then try again.',
        deleteNewApp: true,
      };
    default:
      return null;
  }
}

type OpenStore = () => TabStorage | undefined;

const REPLACED_KEY = 'github-app-replaced';

// The new app is saved by GitHub's redirect to the server, which says nothing
// about the one it replaced, so the tab notes its name before leaving.
export function rememberReplaced(
  old: { name: string; appId: number },
  open: OpenStore = tabStorage,
) {
  try {
    open()?.setItem(REPLACED_KEY, JSON.stringify(old));
  } catch {
    // Without storage the card still shows the new app, only without the line.
  }
}

// The old app's name, once another app is the saved one; '' otherwise.
export function takeReplaced(
  now: { appId: number },
  open: OpenStore = tabStorage,
): string {
  try {
    const store = open();
    const kept: unknown = JSON.parse(store?.getItem(REPLACED_KEY) ?? 'null');
    if (typeof kept !== 'object' || kept === null) return '';
    const { name, appId } = kept as { name?: unknown; appId?: unknown };
    if (appId === now.appId) return '';
    store?.removeItem(REPLACED_KEY);
    return typeof name === 'string' ? name : '';
  } catch {
    return '';
  }
}
