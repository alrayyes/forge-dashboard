import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  type AutoMergeManager,
  advisoryFactsOf,
  autoMergeManagerOf,
  FORGE_LABELS,
  forgeBrandMarkOf,
  forgeIds,
  forgeLabelOf,
  forgeListText,
  forgesManagedBy,
  forgeToneClassOf,
  isKnownForge,
  parseAutoMergeManager,
  registerForgeCapabilities,
  resetForgeCapabilities,
  statusPageUrlOf,
} from './forges';

beforeEach(resetForgeCapabilities);
afterEach(resetForgeCapabilities);

describe('registerForgeCapabilities', () => {
  test('a forge entry teaches its label from the capabilities the API sent', () => {
    registerForgeCapabilities([
      { forge: 'gitea', capabilities: { label: 'Gitea' } },
    ]);

    expect(FORGE_LABELS.gitea).toBe('Gitea');
  });

  test('an entry with no capabilities, or none at all, changes nothing', () => {
    registerForgeCapabilities([{ forge: 'plain' }]);
    registerForgeCapabilities(undefined);

    expect(FORGE_LABELS.plain).toBeUndefined();
  });

  test('no forge is named before a read: the page holds no table of them', () => {
    expect(FORGE_LABELS).toEqual({});
    expect(forgeIds()).toEqual([]);
  });

  test('a later read replaces the label a forge had', () => {
    registerForgeCapabilities([
      { forge: 'forgejo', capabilities: { label: 'Forgejo' } },
    ]);
    registerForgeCapabilities([
      { forge: 'forgejo', capabilities: { label: 'Codeberg' } },
    ]);
    expect(FORGE_LABELS.forgejo).toBe('Codeberg');
  });
});

describe('advisoryFactsOf', () => {
  test('the shipped forges answer before any read', () => {
    expect(advisoryFactsOf('github')).toEqual({
      source: 'dependabot',
      label: 'Dependabot',
      unknownNeedsReason: false,
    });
    expect(advisoryFactsOf('forgejo')).toEqual({
      source: 'osv',
      label: 'OSV',
      unknownNeedsReason: true,
    });
  });

  test('a forge learns its advisory facts from the capabilities the API sent', () => {
    registerForgeCapabilities([
      {
        forge: 'gitea',
        capabilities: {
          label: 'Gitea',
          advisorySource: 'osv',
          advisorySourceLabel: 'Open Source Vulnerabilities',
          advisoryUnknownNeedsReason: true,
        },
      },
    ]);

    expect(advisoryFactsOf('gitea')).toEqual({
      source: 'osv',
      label: 'Open Source Vulnerabilities',
      unknownNeedsReason: true,
    });
  });

  test('a source the server sent no name for has an empty label, never a guessed one', () => {
    registerForgeCapabilities([
      {
        forge: 'gitea',
        capabilities: { label: 'Gitea', advisorySource: 'osv' },
      },
    ]);

    expect(advisoryFactsOf('gitea')?.label).toBe('');
  });

  test('a forge nobody described has no facts, so no default is guessed', () => {
    expect(advisoryFactsOf('nowhere')).toBeUndefined();
  });
});
describe('the shipped forges', () => {
  test('a read of the generated Go table teaches every fact the page reads', () => {
    const fixture = JSON.parse(
      readFileSync(
        new URL(
          '../../../tests/generated/forge-capabilities.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ) as { forges: Record<string, Record<string, unknown>> };

    registerForgeCapabilities(
      Object.entries(fixture.forges).map(([forge, caps]) => ({
        forge,
        capabilities: caps as never,
      })),
    );

    for (const [forge, caps] of Object.entries(fixture.forges)) {
      expect(autoMergeManagerOf(forge)).toBe(
        caps.autoMergeManager as AutoMergeManager,
      );
      expect(FORGE_LABELS[forge]).toBe(caps.label as string);
      expect(forgeBrandMarkOf(forge)).toBe(caps.brandMark as string);
      expect(statusPageUrlOf(forge)).toBe(caps.statusPageUrl as string);
      expect(advisoryFactsOf(forge)).toEqual({
        source: caps.advisorySource as string,
        label: caps.advisorySourceLabel as string,
        unknownNeedsReason: caps.advisoryUnknownNeedsReason as boolean,
      });
    }
  });
});

describe('statusPageUrlOf', () => {
  test('a forge learns its status page from the capabilities the API sent', () => {
    registerForgeCapabilities([
      {
        forge: 'gitea',
        capabilities: {
          label: 'Gitea',
          statusPageUrl: 'https://status.example/',
        },
      },
    ]);

    expect(statusPageUrlOf('gitea')).toBe('https://status.example/');
  });

  test('a forge with none, or one never heard of, has no link', () => {
    expect(statusPageUrlOf('forgejo')).toBe('');
    expect(statusPageUrlOf('nowhere')).toBe('');
  });

  test('reset puts the seeded pages back', () => {
    registerForgeCapabilities([
      { forge: 'github', capabilities: { statusPageUrl: '' } },
    ]);
    resetForgeCapabilities();

    expect(statusPageUrlOf('github')).toBe('https://www.githubstatus.com/');
  });
});

describe('resetForgeCapabilities', () => {
  test('forgets what reads taught', () => {
    registerForgeCapabilities([
      {
        forge: 'gitea',
        capabilities: {
          label: 'Gitea',
          autoMergeManager: 'app',
          advisorySource: 'osv',
        },
      },
      {
        forge: 'forgejo',
        capabilities: {
          label: 'Codeberg',
          autoMergeManager: 'unknown',
          advisorySource: 'other',
        },
      },
    ]);

    resetForgeCapabilities();

    expect(autoMergeManagerOf('gitea')).toBe('unknown');
    expect(FORGE_LABELS.gitea).toBeUndefined();
    expect(advisoryFactsOf('gitea')).toBeUndefined();
    expect(forgeIds()).toEqual([]);
    expect(autoMergeManagerOf('forgejo')).toBe('unknown');
    expect(forgeBrandMarkOf('forgejo')).toBeNull();
    expect(FORGE_LABELS).toEqual({});
    expect(advisoryFactsOf('forgejo')?.source).toBe('osv');
  });
});

describe('the known forges', () => {
  test('before a read no forge is listed, and a well-formed id is let through', () => {
    expect(forgeIds()).toEqual([]);
    expect(isKnownForge('github')).toBe(true);
    expect(isKnownForge('Bad Id')).toBe(false);
    expect(isKnownForge('')).toBe(false);
    expect(isKnownForge(undefined)).toBe(false);
  });

  test('before a read an id the server may send later is let through, odd casing and dots included', () => {
    expect(isKnownForge('GitLab')).toBe(true);
    expect(isKnownForge('git.hub-2_x')).toBe(true);
    expect(isKnownForge('-lead')).toBe(false);
    expect(isKnownForge('x'.repeat(65))).toBe(false);
  });

  test('once a read named the forges, only those are known', () => {
    registerForgeCapabilities([{ forge: 'github' }, { forge: 'forgejo' }]);

    expect(isKnownForge('github')).toBe(true);
    expect(isKnownForge('gitlab')).toBe(false);
  });

  test('a forge the server reports joins the list once, in the order sent', () => {
    registerForgeCapabilities([
      { forge: 'github' },
      { forge: 'forgejo' },
      { forge: 'gitea', capabilities: { label: 'Gitea' } },
      { forge: 'github' },
      { forge: 'gitea' },
    ]);

    expect(forgeIds()).toEqual(['github', 'forgejo', 'gitea']);
    expect(isKnownForge('gitea')).toBe(true);
  });

  test('a forge id is matched exactly, case included', () => {
    registerForgeCapabilities([{ forge: 'github' }]);
    expect(isKnownForge('GitHub')).toBe(false);
    expect(isKnownForge('github ')).toBe(false);
  });

  test('the list handed out is a copy', () => {
    registerForgeCapabilities([{ forge: 'github' }]);
    forgeIds().push('gitlab');

    expect(forgeIds()).toEqual(['github']);
    expect(isKnownForge('gitlab')).toBe(false);
  });

  test('reset forgets a taught forge', () => {
    registerForgeCapabilities([{ forge: 'gitea' }]);
    resetForgeCapabilities();

    expect(forgeIds()).toEqual([]);
  });

  test('the list reads as prose, quoted, and as nothing before a read', () => {
    expect(forgeListText()).toBe('');
    registerForgeCapabilities([{ forge: 'github' }, { forge: 'forgejo' }]);
    expect(forgeListText()).toBe('"github" or "forgejo"');
    registerForgeCapabilities([{ forge: 'gitea' }]);
    expect(forgeListText()).toBe('"github", "forgejo" or "gitea"');
  });
});

const INHERITED_KEYS = [
  'constructor',
  'toString',
  '__proto__',
  'hasOwnProperty',
];

describe('forgeLabelOf and forgeToneClassOf', () => {
  test.each(INHERITED_KEYS)(
    'a forge named %s reads as nobody described it',
    (id) => {
      expect(forgeLabelOf(id)).toBe(id);
      expect(forgeToneClassOf(id)).toBe('');
    },
  );

  test('a badge takes the tone the server sent, and no forge id colours it', () => {
    registerForgeCapabilities([
      {
        forge: 'github',
        capabilities: { label: 'GitHub', badgeTone: 'slate' },
      },
      { forge: 'forgejo', capabilities: { badgeTone: 'orange' } },
      { forge: 'gitea', capabilities: { label: 'Gitea', badgeTone: 'none' } },
    ]);

    expect(forgeToneClassOf('github')).toBe('tone-slate');
    expect(forgeToneClassOf('forgejo')).toBe('tone-orange');
    expect(forgeLabelOf('gitea')).toBe('Gitea');
    expect(forgeToneClassOf('gitea')).toBe('');
  });

  test('a forge sent the same tone under another id takes it', () => {
    registerForgeCapabilities([
      { forge: 'selfhosted', capabilities: { badgeTone: 'orange' } },
    ]);

    expect(forgeToneClassOf('selfhosted')).toBe('tone-orange');
  });

  test.each(['none', 'unknown', 'teal', undefined])(
    'tone %s and a forge never heard of show the neutral badge',
    (tone) => {
      registerForgeCapabilities([
        {
          forge: 'gitea',
          capabilities: { badgeTone: tone as never },
        },
      ]);

      expect(forgeToneClassOf('gitea')).toBe('');
      expect(forgeToneClassOf('never-heard-of')).toBe('');
    },
  );

  test('before any read, no forge has a tone, the shipped ones included', () => {
    expect(forgeToneClassOf('github')).toBe('');
    expect(forgeToneClassOf('forgejo')).toBe('');
  });

  test('github sent as orange is orange, so its id decides nothing', () => {
    registerForgeCapabilities([
      { forge: 'github', capabilities: { badgeTone: 'orange' } },
      { forge: 'forgejo', capabilities: { badgeTone: 'slate' } },
    ]);

    expect(forgeToneClassOf('github')).toBe('tone-orange');
    expect(forgeToneClassOf('forgejo')).toBe('tone-slate');
  });

  test('github sent as none is neutral', () => {
    registerForgeCapabilities([
      { forge: 'github', capabilities: { badgeTone: 'none' } },
    ]);

    expect(forgeToneClassOf('github')).toBe('');
  });

  test('a later read replaces the tone', () => {
    registerForgeCapabilities([
      { forge: 'gitea', capabilities: { badgeTone: 'slate' } },
    ]);
    registerForgeCapabilities([
      { forge: 'gitea', capabilities: { badgeTone: 'unknown' } },
    ]);

    expect(forgeToneClassOf('gitea')).toBe('');
  });
});

describe('registering a forge named like an inherited key', () => {
  test.each(INHERITED_KEYS)('%s registers as a plain forge', (id) => {
    registerForgeCapabilities([
      {
        forge: id,
        capabilities: {
          label: 'Odd',
          autoMergeManager: 'app',
          advisorySource: 'dependabot',
        },
      },
    ]);

    expect(forgeLabelOf(id)).toBe('Odd');
    expect(autoMergeManagerOf(id)).toBe('app');
    expect(advisoryFactsOf(id)?.source).toBe('dependabot');
    expect(Object.getPrototypeOf(FORGE_LABELS)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(advisoryFactsOf('github'))).toBe(
      Object.prototype,
    );
  });
});

describe('forgeBrandMarkOf', () => {
  test.each(INHERITED_KEYS)('a forge named %s has no mark', (id) => {
    expect(forgeBrandMarkOf(id)).toBeNull();
  });

  test('a forge the API describes is keyed by the slug it sends, not its id or label', () => {
    registerForgeCapabilities([
      { forge: 'gitea', capabilities: { label: 'Gitea', brandMark: 'gitea' } },
      {
        forge: 'work',
        capabilities: { label: 'GitHub', brandMark: 'forgejo' },
      },
    ]);

    expect(forgeBrandMarkOf('gitea')).toBe('gitea');
    expect(forgeBrandMarkOf('work')).toBe('forgejo');
  });

  test('a null mark clears what was known, and a forge never described has none', () => {
    registerForgeCapabilities([
      { forge: 'github', capabilities: { brandMark: 'github' } },
    ]);
    registerForgeCapabilities([
      { forge: 'github', capabilities: { brandMark: null } },
    ]);

    expect(forgeBrandMarkOf('github')).toBeNull();
    expect(forgeBrandMarkOf('nowhere')).toBeNull();
  });

  test('no mark is shown before a read, and a read without the field keeps what the page knew', () => {
    expect(forgeBrandMarkOf('github')).toBeNull();
    registerForgeCapabilities([
      { forge: 'github', capabilities: { brandMark: 'github' } },
    ]);
    registerForgeCapabilities([
      { forge: 'github', capabilities: { label: 'GitHub' } },
    ]);

    expect(forgeBrandMarkOf('github')).toBe('github');
  });
});

describe('autoMergeManagerOf', () => {
  test('a forge nobody described is unknown, not the forge, before the first read too', () => {
    expect(autoMergeManagerOf('github')).toBe('unknown');
    expect(autoMergeManagerOf('forgejo')).toBe('unknown');
    expect(autoMergeManagerOf('nowhere')).toBe('unknown');
    expect(autoMergeManagerOf(undefined)).toBe('unknown');
  });

  test('a read teaches app, forge and unknown', () => {
    registerForgeCapabilities([
      { forge: 'a', capabilities: { autoMergeManager: 'app' } },
      { forge: 'b', capabilities: { autoMergeManager: 'forge' } },
      { forge: 'c', capabilities: { autoMergeManager: 'unknown' } },
    ]);
    expect(autoMergeManagerOf('a')).toBe('app');
    expect(autoMergeManagerOf('b')).toBe('forge');
    expect(autoMergeManagerOf('c')).toBe('unknown');
  });

  test('a token this page has never heard of reads unknown', () => {
    expect(parseAutoMergeManager('someone-else')).toBe('unknown');
    expect(parseAutoMergeManager(undefined)).toBe('unknown');
    expect(parseAutoMergeManager(42)).toBe('unknown');
    registerForgeCapabilities([
      {
        forge: 'd',
        capabilities: { autoMergeManager: 'robot' as 'app' },
      },
    ]);
    expect(autoMergeManagerOf('d')).toBe('unknown');
  });

  test('a later read replaces the answer, even with unknown', () => {
    registerForgeCapabilities([
      { forge: 'forgejo', capabilities: { autoMergeManager: 'app' } },
    ]);
    registerForgeCapabilities([
      { forge: 'forgejo', capabilities: { autoMergeManager: 'unknown' } },
    ]);
    expect(autoMergeManagerOf('forgejo')).toBe('unknown');
  });

  test('forgesManagedBy lists only the forges that said so', () => {
    registerForgeCapabilities([
      { forge: 'github', capabilities: { autoMergeManager: 'forge' } },
      { forge: 'forgejo', capabilities: { autoMergeManager: 'app' } },
      { forge: 'c', capabilities: { autoMergeManager: 'unknown' } },
    ]);
    expect(forgesManagedBy('app')).toEqual(['forgejo']);
    expect(forgesManagedBy('forge')).toEqual(['github']);
  });
});

// The page no longer holds these facts: it reads them from the capabilities the
// server sends. This is what keeps that true. The Go test regenerates the JSON
// from the server's own table and fails on drift, so a fact the page reads that
// a shipped forge stops sending fails here, not as a blank in the browser.
describe('the generated capabilities carry every fact the page reads', () => {
  const shipped = Object.entries(
    (
      JSON.parse(
        readFileSync(
          `${import.meta.dir}/../../../tests/generated/forge-capabilities.json`,
          'utf8',
        ),
      ) as { forges: Record<string, Record<string, unknown>> }
    ).forges,
  );

  test('there is at least one shipped forge', () => {
    expect(shipped.length).toBeGreaterThan(0);
  });

  for (const [forge, caps] of shipped) {
    test(`${forge} has a label, a short label, a brand mark and an auto-merge manager`, () => {
      expect(caps.label).toBeTruthy();
      expect(caps.shortLabel).toBeTruthy();
      expect(caps.brandMark).toBeTruthy();
      expect(['app', 'forge']).toContain(caps.autoMergeManager as string);
    });
  }
});
