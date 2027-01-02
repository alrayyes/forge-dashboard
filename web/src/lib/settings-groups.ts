// The six Settings groups and the URL hash that picks one. A hash is either
// a group id ("#behaviour") or the id of a card that older links point at
// ("#api-tokens"); the second opens the card's group and names the card so
// the page can scroll it into view.

import { connectionsCaption } from './data/forge-copy';

export type SettingsGroupId =
  | 'display'
  | 'notifications'
  | 'connections'
  | 'behaviour'
  | 'integrations'
  | 'repositories';

export const SETTINGS_GROUPS: {
  id: SettingsGroupId;
  label: string;
  // A function so a caption naming the forges reads the labels at render time.
  caption: () => string;
}[] = [
  { id: 'display', label: 'Display', caption: () => 'Theme, time zone' },
  {
    id: 'notifications',
    label: 'Notifications',
    caption: () => 'On this device, what for',
  },
  { id: 'connections', label: 'Connections', caption: connectionsCaption },
  {
    id: 'behaviour',
    label: 'Behaviour',
    caption: () => 'Pull requests, issues',
  },
  {
    id: 'integrations',
    label: 'Integrations',
    caption: () => 'API tokens, MCP',
  },
  {
    id: 'repositories',
    label: 'Repositories',
    caption: () => 'Auto-update, rebase bots, ignore',
  },
];

export const DEFAULT_GROUP: SettingsGroupId = 'display';

// Card and field ids that existing links use, and the group each lives in.
const ANCHOR_GROUPS: Record<string, SettingsGroupId> = {
  'issue-settings': 'behaviour',
  'api-tokens': 'integrations',
  'forgejo-url': 'connections',
  'timezone-select': 'display',
};

// Where a link to a card that left Settings goes now, or null.
export function movedAnchorPath(hash: string): string | null {
  return hash === '#passkeys' ? '/account.html' : null;
}

export function groupFromHash(hash: string): {
  group: SettingsGroupId;
  anchor?: string;
} {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  let id = raw;
  try {
    id = decodeURIComponent(raw);
  } catch {
    // keep the raw text
  }
  const direct = SETTINGS_GROUPS.find((g) => g.id === id);
  if (direct) return { group: direct.id };
  // The removed per-forge cards, `<forge>-auto-merge`, sat in Behaviour.
  if (/^[\w-]+-auto-merge$/.test(id)) return { group: 'behaviour' };
  const group = ANCHOR_GROUPS[id];
  if (group) return { group, anchor: id };
  return { group: DEFAULT_GROUP };
}
