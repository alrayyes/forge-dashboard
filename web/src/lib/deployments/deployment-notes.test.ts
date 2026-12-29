import { describe, expect, test } from 'bun:test';
import { formatTime } from '#lib/time.svelte.js';
import { type NotesInput, notesOf } from './deployment-notes.js';
import type { DeploymentBranch } from './deployments.js';

const NOW = Date.parse('2026-08-10T12:00:00Z');
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();

const branch = (
  fullName: string,
  over: Partial<DeploymentBranch> = {},
): DeploymentBranch => ({
  forge: 'github',
  fullName,
  url: 'https://example.test/r',
  staleSince: null,
  ...over,
});

const withEnvs = (
  fullName: string,
  shown = 1,
  total = shown,
  over: Partial<DeploymentBranch> = {},
) =>
  branch(fullName, {
    environments: {
      total,
      historyComplete: true,
      items: Array.from({ length: shown }, (_, i) => ({ name: `env-${i}` })),
    },
    ...over,
  });

const notes = (over: Partial<NotesInput> = {}) =>
  notesOf({
    branches: [withEnvs('acme/shop')],
    rows: 1,
    deploying: ['github'],
    silent: [],
    forges: [{ forge: 'github' }],
    labelOf: (forge) =>
      ({ github: 'GitHub', forgejo: 'Forgejo', other: 'Other' })[forge] ??
      forge,
    now: NOW,
    ...over,
  });

const texts = (over: Partial<NotesInput>) =>
  notes(over).banners.map((b) => b.text);

describe('a forge that cannot be read', () => {
  const stale = [withEnvs('acme/shop', 1, 1, { staleSince: at(-42) })];

  test('says how old its deployments are', () => {
    expect(
      texts({
        branches: stale,
        forges: [{ forge: 'github', reachable: false }],
      }),
    ).toEqual([
      'GitHub can’t be read right now, so these are the deployments last read 42 min ago.',
    ]);
  });

  test('says when a spent request limit comes back', () => {
    const resetsAt = at(24);
    expect(
      texts({
        branches: stale,
        forges: [
          {
            forge: 'github',
            rateLimits: [{ name: 'rest', limit: 5000, remaining: 0, resetsAt }],
          },
        ],
      }),
    ).toEqual([
      `GitHub’s request limit is used up, so these are the deployments last read 42 min ago. They update after ${formatTime(resetsAt, undefined, NOW)}.`,
    ]);
  });

  test('says they may be missing when there are none', () => {
    const out = notes({
      branches: [],
      rows: 0,
      forges: [{ forge: 'github', reachable: false }],
    });
    expect(out.banners.map((b) => b.text)).toEqual([
      'GitHub can’t be read right now, so its deployments may be missing.',
    ]);
    expect(out.empty).toBeNull();
  });

  test('says nothing about a forge with no deployments to show', () => {
    expect(
      texts({
        deploying: ['github'],
        silent: ['forgejo'],
        forges: [{ forge: 'forgejo', reachable: false }],
      }),
    ).toEqual([]);
  });

  test('its rows are stale', () => {
    expect(
      notes({ forges: [{ forge: 'github', reachable: false }] }).down,
    ).toEqual(['github']);
  });
});

describe('permission refused', () => {
  const refused = (name: string) =>
    branch(name, { environmentsError: 'forbidden' });

  test('names the repositories and links Settings', () => {
    const out = notes({
      branches: [
        withEnvs('acme/shop'),
        refused('acme/admin'),
        refused('acme/legacy'),
      ],
    });
    expect(out.banners).toEqual([
      {
        key: 'forbidden-github',
        text: 'Forge Board may not read the deployments of acme/admin and acme/legacy. Allow “Deployments” for it in',
        link: { text: 'Settings', href: '/settings.html#connections' },
      },
    ]);
  });

  test('names the forge when every repository refuses', () => {
    const out = notes({
      branches: [refused('acme/admin'), refused('acme/legacy')],
      rows: 0,
    });
    expect(out.banners.map((b) => b.text)).toEqual([
      'Forge Board may not read deployments on GitHub. Allow “Deployments” for it in',
    ]);
    expect(out.empty).toBeNull();
  });
});

describe('a read that failed for one repository', () => {
  test('names it', () => {
    expect(
      texts({
        branches: [branch('acme/admin', { environmentsError: 'unreadable' })],
      }),
    ).toEqual([
      'Couldn’t read the deployments of acme/admin, so what is shown for it may be out of date or missing.',
    ]);
  });
});

describe('more environments than are sent', () => {
  test('says how many are shown', () => {
    expect(notes({ branches: [withEnvs('acme/docs', 10, 23)] }).capped).toEqual(
      [
        'acme/docs has 23 environments. 10 are shown: failed and waiting ones first, then the ones used last.',
      ],
    );
  });

  test('says nothing when all are sent', () => {
    expect(notes().capped).toEqual([]);
  });
});

describe('no deployments', () => {
  const none = { branches: [branch('acme/shop')], rows: 0 };

  test('says where they come from', () => {
    expect(notes(none).empty).toBe(
      'No deployments yet. An environment appears here once a workflow or a service deploys to it on GitHub.',
    );
  });

  test('names the forges that record none', () => {
    expect(notes({ ...none, silent: ['forgejo'] }).empty).toEndWith(
      'on GitHub. Forgejo doesn’t record deployments.',
    );
    expect(notes({ ...none, silent: ['forgejo', 'other'] }).empty).toEndWith(
      'Forgejo and Other don’t record deployments.',
    );
  });

  test('says nothing while there are rows', () => {
    expect(notes().empty).toBeNull();
  });
});
