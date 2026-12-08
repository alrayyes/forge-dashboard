import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  appConnectionCopy,
  appHeldAutoMergeCopy,
  approveLinkCopy,
  autoMergeGroupNote,
  connectionsCaption,
  forgeNameList,
  noReposCopy,
  pageDescription,
  scheduledOnCopy,
  settingsDescription,
} from './forge-copy';
import {
  FORGE_LABELS,
  forgesManagedBy,
  registerForgeCapabilities,
  resetForgeCapabilities,
} from './forges';
import { teachShippedForges } from './forges-fixture';

beforeEach(teachShippedForges);

afterEach(resetForgeCapabilities);

describe('forge copy comes from the label', () => {
  test('the approve link names the forge it opens', () => {
    registerForgeCapabilities([
      { forge: 'gitea', capabilities: { label: 'Gitea' } },
    ]);

    expect(approveLinkCopy('gitea')).toEqual({
      text: 'Approve on Gitea',
      ariaLabel: 'Approve on Gitea (opens the checks page in a new tab)',
    });
    expect(approveLinkCopy('github').text).toBe('Approve on GitHub');
  });

  test('a forge with no label falls back to its id', () => {
    expect(approveLinkCopy('mystery').text).toBe('Approve on mystery');
  });

  test('the scheduled-on strings use the label', () => {
    registerForgeCapabilities([
      { forge: 'forgejo', capabilities: { label: 'Codeberg' } },
    ]);

    expect(scheduledOnCopy('forgejo')).toEqual({
      note: 'Scheduled on Codeberg',
      cancelled: 'Merge scheduled on Codeberg cancelled.',
      cancelling: 'Cancelling the merge scheduled on Codeberg…',
      cancelLabel: 'Cancel auto-merge scheduled on Codeberg',
      cancelTitle: 'Cancels the merge scheduled on Codeberg.',
    });
  });

  test('the group note names the forge, twice', () => {
    registerForgeCapabilities([
      { forge: 'forgejo', capabilities: { label: 'Codeberg' } },
    ]);

    expect(autoMergeGroupNote('forgejo')).toBe(
      'Auto-merge on Codeberg is handled by Forge Dashboard, not Codeberg itself. Manage it in ',
    );
  });

  test('a list of names reads as prose', () => {
    expect(forgeNameList(['GitHub'])).toBe('GitHub');
    expect(forgeNameList(['GitHub', 'Forgejo'])).toBe('GitHub and Forgejo');
    expect(forgeNameList(['A', 'B', 'C'])).toBe('A, B and C');
  });

  test('the empty webhooks state names every forge it can take credentials for', () => {
    expect(noReposCopy()).toBe(
      'Nothing tracked yet — save GitHub or Forgejo credentials in Settings first.',
    );
    registerForgeCapabilities([
      { forge: 'gitea', capabilities: { label: 'Gitea' } },
    ]);
    expect(noReposCopy()).toBe(
      'Nothing tracked yet — save GitHub, Forgejo or Gitea credentials in Settings first.',
    );
  });

  test('page descriptions name every forge the app knows', () => {
    registerForgeCapabilities([
      { forge: 'gitea', capabilities: { label: 'Gitea' } },
    ]);

    expect(pageDescription('issues')).toBe(
      'Open issues across your GitHub, Forgejo and Gitea repositories, in one list.',
    );
    expect(pageDescription('pulls')).toContain(
      'across your GitHub, Forgejo and Gitea repositories',
    );
    expect(pageDescription('releases')).toContain('Merge and Update branch');
    expect(pageDescription('bots')).toContain('Dependabot and Renovate');
  });
});

describe('appConnectionCopy', () => {
  test('keeps the GitHub wording for GitHub', () => {
    expect(appConnectionCopy('github')).toEqual({
      dependabotNeedsToken:
        'Dependabot ignores commands from a GitHub App. Connect your GitHub account or save a personal access token.',
    });
  });

  test('an unlisted forge reads with its own label, not GitHub', () => {
    registerForgeCapabilities([
      { forge: 'gitea', capabilities: { label: 'Gitea' } },
    ]);
    const copy = appConnectionCopy('gitea');
    expect(copy.dependabotNeedsToken).toContain(
      'Connect your Gitea account or save a personal access token',
    );
    expect(JSON.stringify(copy)).not.toContain('GitHub');
  });
});

describe('settings copy comes from the label', () => {
  test('the Connections caption and page description list every forge', () => {
    expect(connectionsCaption()).toBe('GitHub, Forgejo');
    expect(settingsDescription()).toContain('GitHub and Forgejo connections');
    registerForgeCapabilities([
      { forge: 'gitea', capabilities: { label: 'Gitea' } },
    ]);
    expect(connectionsCaption()).toBe('GitHub, Forgejo, Gitea');
    expect(settingsDescription()).toContain(
      'GitHub, Forgejo and Gitea connections',
    );
  });

  test('the auto-merge card names the forge that holds the merge', () => {
    registerForgeCapabilities([
      { forge: 'forgejo', capabilities: { label: 'Codeberg' } },
    ]);
    const c = appHeldAutoMergeCopy('forgejo');

    expect(c.heading).toBe('Codeberg auto-merge');
    expect(c.intro).toBe(
      "Auto-merge on Codeberg is handled by Forge Dashboard, not Codeberg itself. Codeberg's own scheduled merge can't be read back, so this app keeps the intent and does the merging.",
    );
    expect(c.items.join(' ')).not.toContain('Forgejo');
    expect(c.items.join(' ')).toContain('Codeberg');
  });

  test('the settings card describes the armed row as it is drawn', () => {
    const items = appHeldAutoMergeCopy('forgejo').items;

    expect(items[1]).toStartWith(
      'An armed pull request shows a pressed "Auto-merge" button on its row, and its pop-up shows "Auto-merge on" and "Managed by Forge Dashboard".',
    );
    expect(items[2]).toBe(
      'While it waits, the reason is in that button\'s tooltip and in the pop-up, such as checks still running. Once it stops, the row reads "Stopped" and the pop-up says why: a failed check, a conflict, or a merge Forgejo refused.',
    );
    expect(items[3]).toStartWith(
      'Pressing "Auto-merge" again removes the intent.',
    );
  });
});

describe('copy before the first read names no forge', () => {
  test('no sentence has a gap where the forges would be', () => {
    resetForgeCapabilities();

    expect(pageDescription('issues')).toBe(
      'Open issues across your repositories, in one list.',
    );
    expect(noReposCopy()).toBe(
      'Nothing tracked yet — save credentials in Settings first.',
    );
  });
});

describe('settings copy with fewer forges', () => {
  test('one forge reads without a conjunction, none without a gap', () => {
    for (const k of Object.keys(FORGE_LABELS)) delete FORGE_LABELS[k];
    expect(connectionsCaption()).toBe('');
    expect(settingsDescription()).toBe(
      'Your appearance, connections, pull request behavior, webhooks, passkeys and API tokens.',
    );
    FORGE_LABELS.github = 'GitHub';
    expect(connectionsCaption()).toBe('GitHub');
    expect(settingsDescription()).toContain(
      'Your appearance, GitHub connections,',
    );
  });
});

describe('forgesManagedBy', () => {
  test('is empty when no forge is managed that way', () => {
    registerForgeCapabilities([
      { forge: 'forgejo', capabilities: { autoMergeManager: 'forge' } },
    ]);
    expect(forgesManagedBy('app')).toEqual([]);
  });

  test('lists several forges in registered order', () => {
    registerForgeCapabilities([
      { forge: 'gitea', capabilities: { autoMergeManager: 'app' } },
    ]);
    expect(forgesManagedBy('app')).toEqual(['forgejo', 'gitea']);
  });

  test('an unknown forge is never managed by the app', () => {
    expect(forgesManagedBy('app')).not.toContain('mystery');
  });

  test('lists the forges whose app holds auto-merge', () => {
    expect(forgesManagedBy('app')).toEqual(['forgejo']);
  });
});

test('one auto-merge card per forge whose app holds the merge, none for an unknown one', () => {
  registerForgeCapabilities([
    {
      forge: 'gitea',
      capabilities: { label: 'Gitea', autoMergeManager: 'app' },
    },
    {
      forge: 'mystery',
      capabilities: { label: 'Mystery', autoMergeManager: 'unknown' },
    },
  ]);
  const headings = forgesManagedBy('app').map(
    (f) => appHeldAutoMergeCopy(f).heading,
  );
  expect(headings).toEqual(['Forgejo auto-merge', 'Gitea auto-merge']);
});
