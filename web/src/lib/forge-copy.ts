// Copy that names a forge, built from the forge's label so a forge added
// server-side reads right with no edit here (#4073). Behaviour never branches
// on these strings; they are wording only.

import { FORGE_LABELS, forgeLabelOf } from './forges';

function name(forge: string): string {
  return forgeLabelOf(forge);
}

export function approveLinkCopy(forge: string): {
  text: string;
  ariaLabel: string;
} {
  const text = `Approve on ${name(forge)}`;
  return { text, ariaLabel: `${text} (opens the checks page in a new tab)` };
}

// The link out of a conflict, which only the forge's own page can resolve.
export function resolveLinkCopy(forge: string): {
  text: string;
  ariaLabel: string;
} {
  // The visible word is short so it fits the action slot with any forge's
  // name; the name is in the accessible name, which starts with the visible
  // word (WCAG 2.5.3).
  return {
    text: 'Resolve',
    ariaLabel: `Resolve on ${name(forge)} (opens the pull request in a new tab)`,
  };
}

// The link out of a stopped auto-merge, whose cause is fixed on the forge.
export function openLinkCopy(forge: string): {
  text: string;
  ariaLabel: string;
} {
  return {
    text: 'Open',
    ariaLabel: `Open on ${name(forge)} (opens the pull request in a new tab)`,
  };
}

// The words around a merge the forge itself holds.
export function scheduledOnCopy(forge: string) {
  const n = name(forge);
  return {
    note: `Scheduled on ${n}`,
    cancelled: `Merge scheduled on ${n} cancelled.`,
    cancelling: `Cancelling the merge scheduled on ${n}…`,
    cancelTitle: `Cancels the merge scheduled on ${n}.`,
  };
}

// The text before the Help link under a group heading.
export function autoMergeGroupNote(forge: string): string {
  const n = name(forge);
  return `Auto-merge on ${n} is handled by Forge Dashboard, not ${n} itself. `;
}

export function forgeNameList(
  names: readonly string[],
  conjunction = 'and',
): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} ${conjunction} ${names[names.length - 1]}`;
}

// The Repositories group's empty state.
export function noReposCopy(): string {
  const forges = forgeNameList(Object.values(FORGE_LABELS), 'or');
  return `Nothing tracked yet — save ${forges ? `${forges} ` : ''}credentials in Settings first.`;
}

export type PageView = 'issues' | 'releases' | 'bots' | 'pulls';

export function pageDescription(view: PageView): string {
  const forges = forgeNameList(Object.values(FORGE_LABELS));
  const where = `across your ${forges ? `${forges} ` : ''}repositories`;
  switch (view) {
    case 'issues':
      return `Open issues ${where}, in one list.`;
    case 'releases':
      return `Release pull requests waiting to ship ${where}, with Merge and Update branch on each.`;
    case 'bots':
      return `Dependabot and Renovate pull requests ${where}, with the actions you can take on each.`;
    default:
      return `Open pull requests ${where}, with the actions you can take on each.`;
  }
}

// The Repositories group's words about an app connection, named by the forge's label.
export function appConnectionCopy(forge: string) {
  const n = name(forge);
  return {
    dependabotNeedsAccount: `Dependabot ignores commands from a ${n} App. Connect your ${n} account on the Account page to send them as you.`,
  };
}

// The Connections group's caption in Settings.
export function connectionsCaption(): string {
  return Object.values(FORGE_LABELS).join(', ');
}

// The Settings page's meta description.
export function settingsDescription(): string {
  const forges = forgeNameList(Object.values(FORGE_LABELS));
  const connections = forges ? `${forges} connections` : 'connections';
  return `Your appearance, ${connections}, pull request behavior, webhooks, passkeys and API tokens.`;
}
