import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_GROUP,
  groupFromHash,
  movedAnchorPath,
  SETTINGS_GROUPS,
} from './settings-groups.js';

describe('settings groups', () => {
  // The per-forge auto-merge cards are gone (#8497): an old link still opens
  // the group they were in, and names no card to scroll to.
  test('the removed auto-merge card anchors open Behaviour and name no card', () => {
    for (const id of ['forgejo-auto-merge', 'gitea-auto-merge']) {
      expect(groupFromHash(`#${id}`)).toEqual({ group: 'behaviour' });
    }
  });

  test('Behaviour no longer names auto-merge in its caption', () => {
    const behaviour = SETTINGS_GROUPS.find((g) => g.id === 'behaviour');
    expect(behaviour?.caption()).toBe('Pull requests, issues');
  });

  test('six groups in the agreed order, Repositories last', () => {
    expect(SETTINGS_GROUPS.map((g) => g.label)).toEqual([
      'Display',
      'Notifications',
      'Connections',
      'Behaviour',
      'Integrations',
      'Repositories',
    ]);
  });

  test('Repositories opens from its own hash, with its caption', () => {
    expect(groupFromHash('#repositories')).toEqual({ group: 'repositories' });
    const repositories = SETTINGS_GROUPS.find((g) => g.id === 'repositories');
    expect(repositories?.caption()).toBe('Auto-update, rebase bots, ignore');
  });

  test('Integrations no longer names Webhooks in its caption', () => {
    const integrations = SETTINGS_GROUPS.find((g) => g.id === 'integrations');
    expect(integrations?.caption()).not.toMatch(/webhook/i);
  });

  test('no hash and unknown hashes open Display', () => {
    expect(groupFromHash('')).toEqual({ group: DEFAULT_GROUP });
    expect(groupFromHash('#')).toEqual({ group: 'display' });
    expect(groupFromHash('#nonsense')).toEqual({ group: 'display' });
  });

  test('a group id opens that group and scrolls nowhere', () => {
    for (const g of SETTINGS_GROUPS) {
      expect(groupFromHash(`#${g.id}`)).toEqual({ group: g.id });
    }
  });

  test('an existing card anchor opens its group and names the card', () => {
    expect(groupFromHash('#issue-settings')).toEqual({
      group: 'behaviour',
      anchor: 'issue-settings',
    });
    expect(groupFromHash('#api-tokens')).toEqual({
      group: 'integrations',
      anchor: 'api-tokens',
    });
    expect(groupFromHash('#forgejo-url')).toEqual({
      group: 'connections',
      anchor: 'forgejo-url',
    });
    expect(groupFromHash('#timezone-select')).toEqual({
      group: 'display',
      anchor: 'timezone-select',
    });
  });

  // Passkeys moved to the Account page (#8449); old links follow them.
  test('the old Passkeys link leads to Account', () => {
    expect(movedAnchorPath('#passkeys')).toBe('/account.html');
    expect(movedAnchorPath('#api-tokens')).toBeNull();
    expect(movedAnchorPath('')).toBeNull();
  });

  test('there is no Sharing group, and an old #sharing link opens Display', () => {
    expect(SETTINGS_GROUPS.map((g) => g.id)).not.toContain('sharing');
    expect(groupFromHash('#sharing')).toEqual({ group: 'display' });
  });
});
