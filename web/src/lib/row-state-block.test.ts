/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { rowStateBlock } from './row-state-block';

// What Copy adds to a failed action's details: the state the dashboard held
// for the row, named field by field. A row carries titles, bodies, avatars and
// more, and none of it may reach a bug report.

const row = {
  forge: 'github',
  repo: 'homelab/vps-docker',
  number: 2219,
  headSha: 'a'.repeat(40),
  mergeStatus: 'conflict',
  conflictConfirmed: false,
  behind: true,
  status: { code: 'conflict', message: 'Has conflicts.', next: 'Rebase it.' },
  autoMergeEnabled: true,
  autoMerge: { state: 'waiting', code: 'behind', message: 'Waiting.' },
  checks: { passed: 3, running: 1, waiting: 0, failed: 2, skipped: 1 },
  allowedActions: [
    { action: 'merge', primary: true, blocked: { code: 'conflict' } },
    { action: 'close' },
  ],
  // Everything below must stay out.
  title: 'Secret roadmap: bump foo',
  body: 'Private description',
  author: 'octocat',
  authorAvatarUrl: 'https://avatars.example/octocat.png',
  authorUrl: 'https://github.com/octocat',
  url: 'https://github.com/homelab/vps-docker/pull/2219',
  labels: [{ name: 'internal-only' }],
  reviewComments: 4,
  conversationComments: 2,
  token: 'ghp_SECRET',
  headers: { Authorization: 'Bearer SECRET' },
};

describe('the row state block for Copy', () => {
  test('names the row facts and the dashboard version', () => {
    expect(rowStateBlock(row, '9.150.0')).toEqual({
      forge: 'github',
      repo: 'homelab/vps-docker',
      number: 2219,
      headSha: 'a'.repeat(40),
      mergeStatus: 'conflict',
      conflictConfirmed: false,
      status: { code: 'conflict' },
      autoMerge: { enabled: true, state: 'waiting', code: 'behind' },
      checks: { passed: 3, running: 1, waiting: 0, failed: 2, skipped: 1 },
      behind: true,
      allowedActions: [
        { action: 'merge', primary: true, blockedCode: 'conflict' },
        { action: 'close' },
      ],
      version: '9.150.0',
    });
  });

  test('carries no title, body, avatar, url, label, comment, token or header', () => {
    const text = JSON.stringify(rowStateBlock(row, '9.150.0'));

    for (const leak of [
      'Secret roadmap',
      'Private description',
      'octocat',
      'avatars.example',
      'https://',
      'internal-only',
      'ghp_SECRET',
      'Bearer',
      'Authorization',
      'Has conflicts',
      'Rebase it',
    ])
      expect(text).not.toContain(leak);
  });

  test('a field the row lacks is left out, and an unknown version is left out', () => {
    expect(
      rowStateBlock({ forge: 'forgejo', repo: 'a/b', number: 1 }, undefined),
    ).toEqual({ forge: 'forgejo', repo: 'a/b', number: 1 });
  });

  test('auto-merge keeps each field it has and none it lacks', () => {
    const base = { forge: 'github', repo: 'a/b' };
    expect(
      rowStateBlock({ ...base, autoMergeEnabled: false }, undefined),
    ).toEqual({ ...base, autoMerge: { enabled: false } });
    expect(
      rowStateBlock({ ...base, autoMerge: { state: 'stopped' } }, undefined),
    ).toEqual({ ...base, autoMerge: { state: 'stopped' } });
    expect(
      rowStateBlock({ ...base, autoMerge: { code: 'behind' } }, undefined),
    ).toEqual({ ...base, autoMerge: { code: 'behind' } });
    expect(
      rowStateBlock(
        { ...base, autoMergeEnabled: null, autoMerge: {} },
        undefined,
      ),
    ).toEqual({ ...base, autoMerge: {} });
    expect(
      rowStateBlock(
        { ...base, autoMergeEnabled: null, autoMerge: null },
        undefined,
      ),
    ).toEqual(base);
  });
});
