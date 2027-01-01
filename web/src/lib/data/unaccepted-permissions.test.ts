import { describe, expect, test } from 'bun:test';
import {
  accountFor,
  dialogNote,
  dismissedNotices,
  dismissNotice,
  noticeKey,
  permissionsIntro,
  type UnacceptedAccount,
} from './unaccepted-permissions.js';

const read = (name: string) => ({ name, required: 'read' as const });

const account = (...names: string[]): UnacceptedAccount => ({
  forge: 'github',
  account: 'demo-lab',
  url: '',
  permissions: names.map(read),
});

function memory() {
  const held = new Map<string, string>();
  return {
    getItem: (k: string) => held.get(k) ?? null,
    setItem: (k: string, v: string) => void held.set(k, v),
  };
}

describe('the sentence of the notice', () => {
  test('names every permission, and says they only read', () => {
    expect(
      permissionsIntro(
        account('secret_scanning_alerts', 'security_events', 'deployments'),
      ),
    ).toEqual({
      lead: "hasn't accepted these read-only permissions:",
      list: 'Secret scanning alerts, Code scanning alerts, Deployments.',
    });
  });

  test("names the organization permissions as GitHub's pages do (#8764)", () => {
    expect(
      permissionsIntro(
        account('organization_administration', 'organization_plan'),
      ).list,
    ).toBe('Organization administration, Organization plan.');
  });

  test('names the access token permission as GitHub does (#8767)', () => {
    expect(
      permissionsIntro(account('organization_personal_access_tokens')).list,
    ).toBe('Personal access tokens (organization).');
  });

  test('speaks of one permission, and drops read-only when it writes', () => {
    expect(
      permissionsIntro({
        ...account(),
        permissions: [{ name: 'repository_hooks', required: 'write' }],
      }),
    ).toEqual({
      lead: "hasn't accepted this permission:",
      list: 'Repository hooks.',
    });
  });
});

describe('the level above read', () => {
  const write = {
    ...account(),
    permissions: [{ name: 'deployments', required: 'write' as const }],
  };

  // The account may already hold read, so only write is named.
  test('is named, so read is not said to be missing', () => {
    expect(permissionsIntro(write).list).toBe('Deployments (write).');
  });

  test('is a different notice from the read', () => {
    expect(noticeKey(write)).not.toBe(noticeKey(account('deployments')));
  });

  // Notices dismissed before the level was part of the key stay dismissed.
  test('leaves the key of a read permission as it was', () => {
    expect(noticeKey(account('deployments'))).toBe(
      'github/demo-lab:deployments',
    );
  });
});

describe('the line in the alerts dialog', () => {
  test('says only dependency advisories are listed when nothing else can be', () => {
    expect(
      dialogNote(
        account(
          'secret_scanning_alerts',
          'security_events',
          'repository_advisories',
        ),
      ),
    ).toBe(
      "Only dependency advisories are listed. demo-lab hasn't accepted the permissions for leaked secrets, code scanning and reports.",
    );
  });

  test('names just what is missing', () => {
    expect(dialogNote(account('security_events', 'deployments'))).toBe(
      "demo-lab hasn't accepted the permission for code scanning, so those alerts aren't listed.",
    );
    expect(
      dialogNote(account('secret_scanning_alerts', 'repository_advisories')),
    ).toBe(
      "demo-lab hasn't accepted the permissions for leaked secrets and reports, so those alerts aren't listed.",
    );
  });

  test('says nothing when what is missing lists no alerts', () => {
    expect(dialogNote(account('deployments'))).toBeNull();
    expect(dialogNote(undefined)).toBeNull();
  });
});

test('finds the account a repository belongs to, whatever the case', () => {
  const accounts = [account('deployments')];
  expect(accountFor(accounts, 'github', 'Demo-Lab/app')).toBe(accounts[0]);
  expect(accountFor(accounts, 'forgejo', 'demo-lab/app')).toBeUndefined();
  expect(accountFor(accounts, 'github', 'other/app')).toBeUndefined();
});

describe('a dismissed notice', () => {
  test('stays away until there is something else to accept', () => {
    const store = memory();
    dismissNotice(account('deployments'), store);
    expect(dismissedNotices(store)).toContain(
      noticeKey(account('deployments')),
    );
    expect(dismissedNotices(store)).not.toContain(
      noticeKey(account('deployments', 'security_events')),
    );
  });

  test('survives storage that is missing, broken or refuses', () => {
    expect(dismissedNotices(undefined)).toEqual([]);
    expect(dismissedNotices({ getItem: () => '{', setItem: () => {} })).toEqual(
      [],
    );
    expect(() =>
      dismissNotice(account('deployments'), {
        getItem: () => null,
        setItem: () => {
          throw new Error('full');
        },
      }),
    ).not.toThrow();
  });
});
