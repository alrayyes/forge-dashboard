import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  type AutoMergeManager,
  advisoryFactsOf,
  autoMergeManagerOf,
  FORGE_LABELS,
  forgeBrandMarkOf,
  forgeCan,
  forgeIds,
  forgeLabelOf,
  forgeListText,
  forgesManagedBy,
  forgeToneClassOf,
  imagePolicyOf,
  isKnownForge,
  parseAutoMergeManager,
  rateLimitDocsUrlOf,
  rateLimitModelOf,
  registerForgeCapabilities,
  resetForgeCapabilities,
  statusPageUrlOf,
} from './forges';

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

  test('the shipped forges are named before any read, and capabilities override', () => {
    expect(FORGE_LABELS.github).toBe('GitHub');
    expect(FORGE_LABELS.forgejo).toBe('Forgejo');

    try {
      registerForgeCapabilities([
        { forge: 'forgejo', capabilities: { label: 'Codeberg' } },
      ]);
      expect(FORGE_LABELS.forgejo).toBe('Codeberg');
    } finally {
      // Put the seed back even when the assertion fails, so a failure here
      // doesn't leak a label into later tests in the same process.
      registerForgeCapabilities([
        { forge: 'forgejo', capabilities: { label: 'Forgejo' } },
      ]);
    }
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
describe('forgeCan', () => {
  test('the shipped forges answer as the generated Go table does', () => {
    const fixture = JSON.parse(
      readFileSync(
        new URL(
          '../../../tests/generated/forge-capabilities.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ) as { forges: Record<string, Record<string, unknown>> };

    for (const [forge, caps] of Object.entries(fixture.forges)) {
      for (const flag of [
        'servesRunningLog',
        'serverLogExcerpts',
        'approvalGatedRuns',
      ] as const) {
        expect(forgeCan(forge, flag)).toBe(caps[flag] as boolean);
      }
      expect(autoMergeManagerOf(forge)).toBe(
        caps.autoMergeManager as AutoMergeManager,
      );
      expect(FORGE_LABELS[forge]).toBe(caps.label as string);
      expect(forgeBrandMarkOf(forge)).toBe(caps.brandMark as string);
      expect(rateLimitModelOf(forge)).toBe(caps.rateLimitModel as string);
      expect(statusPageUrlOf(forge)).toBe(caps.statusPageUrl as string);
      expect(rateLimitDocsUrlOf(forge)).toBe(caps.rateLimitDocsUrl as string);
      expect(advisoryFactsOf(forge)).toEqual({
        source: caps.advisorySource as string,
        label: caps.advisorySourceLabel as string,
        unknownNeedsReason: caps.advisoryUnknownNeedsReason as boolean,
      });
      const prefix = caps.signedAttachmentPrefix as string;
      expect(imagePolicyOf(forge)).toEqual({
        hosts: caps.imageHosts as string[],
        ...(prefix ? { signedAttachmentPrefix: prefix } : {}),
      });
    }
  });

  test("a registered forge brings its own image policy, replacing the seed's", () => {
    registerForgeCapabilities([
      {
        forge: 'gitea',
        capabilities: {
          imageHosts: ['cdn.gitea.test'],
          signedAttachmentPrefix: 'https://cdn.gitea.test/files/',
        },
      },
      {
        forge: 'github',
        capabilities: { imageHosts: [], signedAttachmentPrefix: '' },
      },
    ]);

    expect(imagePolicyOf('gitea')).toEqual({
      hosts: ['cdn.gitea.test'],
      signedAttachmentPrefix: 'https://cdn.gitea.test/files/',
    });
    expect(imagePolicyOf('github')).toEqual({ hosts: [] });
  });

  test('a read that names no image fields keeps the image policy it had', () => {
    registerForgeCapabilities([
      { forge: 'github', capabilities: { label: 'GitHub' } },
    ]);

    expect(imagePolicyOf('github')?.hosts).toContain('github.com');
  });

  test('a registered third forge brings its own rate limit model', () => {
    registerForgeCapabilities([
      { forge: 'gitea', capabilities: { rateLimitModel: 'graphql_and_rest' } },
    ]);

    expect(rateLimitModelOf('gitea')).toBe('graphql_and_rest');
    expect(rateLimitModelOf('never-heard-of')).toBe('');
  });

  test('a forge the page has not heard of can do nothing', () => {
    expect(forgeCan('unknown', 'servesRunningLog')).toBe(false);
    expect(forgeCan(undefined, 'servesRunningLog')).toBe(false);
  });

  test('a registered third forge says whether it serves a running log', () => {
    registerForgeCapabilities([
      { forge: 'gitea', capabilities: { servesRunningLog: true } },
      { forge: 'other', capabilities: { servesRunningLog: false } },
    ]);

    expect(forgeCan('gitea', 'servesRunningLog')).toBe(true);
    expect(forgeCan('other', 'servesRunningLog')).toBe(false);
    expect(forgeCan('never-heard-of', 'servesRunningLog')).toBe(false);
  });

  test('a read teaches the flags a forge sent', () => {
    registerForgeCapabilities([
      { forge: 'gitea', capabilities: { servesRunningLog: true } },
    ]);

    expect(forgeCan('gitea', 'servesRunningLog')).toBe(true);
    expect(forgeCan('gitea', 'serverLogExcerpts')).toBe(false);
  });
});

describe('rateLimitDocsUrlOf', () => {
  test('a forge learns its rate limit docs from the capabilities the API sent', () => {
    registerForgeCapabilities([
      {
        forge: 'gitea',
        capabilities: { rateLimitDocsUrl: 'https://docs.example/limits' },
      },
    ]);

    expect(rateLimitDocsUrlOf('gitea')).toBe('https://docs.example/limits');
  });

  test('a forge with none, or one never heard of, has no link', () => {
    expect(rateLimitDocsUrlOf('forgejo')).toBe('');
    expect(rateLimitDocsUrlOf('nowhere')).toBe('');
  });

  test('an empty answer clears the seeded link, and reset puts it back', () => {
    registerForgeCapabilities([
      { forge: 'github', capabilities: { rateLimitDocsUrl: '' } },
    ]);
    expect(rateLimitDocsUrlOf('github')).toBe('');

    resetForgeCapabilities();

    expect(rateLimitDocsUrlOf('github')).toContain('docs.github.com');
  });
});

describe('rateLimitModelOf', () => {
  // Kept on purpose, like the flags: a read that names the forge but not the
  // model leaves what the page already learned. The API always sends the
  // model, so this only shields a partial payload from erasing it.
  test('a re-registration without a model keeps the one already learned', () => {
    registerForgeCapabilities([
      { forge: 'gitea', capabilities: { rateLimitModel: 'graphql_and_rest' } },
    ]);
    registerForgeCapabilities([
      { forge: 'gitea', capabilities: { label: 'Gitea' } },
    ]);

    expect(rateLimitModelOf('gitea')).toBe('graphql_and_rest');
  });

  test('a re-registration with a new model replaces the old one', () => {
    registerForgeCapabilities([
      { forge: 'gitea', capabilities: { rateLimitModel: 'graphql_and_rest' } },
    ]);
    registerForgeCapabilities([
      { forge: 'gitea', capabilities: { rateLimitModel: 'rest' } },
    ]);

    expect(rateLimitModelOf('gitea')).toBe('rest');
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
  test('forgets what reads taught and restores the seed', () => {
    registerForgeCapabilities([
      {
        forge: 'gitea',
        capabilities: {
          label: 'Gitea',
          servesRunningLog: true,
          advisorySource: 'osv',
        },
      },
      {
        forge: 'forgejo',
        capabilities: {
          label: 'Codeberg',
          servesRunningLog: false,
          advisorySource: 'other',
        },
      },
    ]);

    resetForgeCapabilities();

    expect(forgeCan('gitea', 'servesRunningLog')).toBe(false);
    expect(FORGE_LABELS.gitea).toBeUndefined();
    expect(advisoryFactsOf('gitea')).toBeUndefined();
    expect(forgeCan('forgejo', 'servesRunningLog')).toBe(true);
    expect(FORGE_LABELS.forgejo).toBe('Forgejo');
    expect(advisoryFactsOf('forgejo')?.source).toBe('osv');
  });
});

describe('the known forges', () => {
  test('the shipped forges are known before any read', () => {
    expect(forgeIds()).toEqual(['github', 'forgejo']);
    expect(isKnownForge('github')).toBe(true);
    expect(isKnownForge('gitlab')).toBe(false);
  });

  test('a forge the server reports joins the list once, after the shipped ones', () => {
    registerForgeCapabilities([
      { forge: 'gitea', capabilities: { label: 'Gitea' } },
      { forge: 'github' },
      { forge: 'gitea' },
    ]);

    expect(forgeIds()).toEqual(['github', 'forgejo', 'gitea']);
    expect(isKnownForge('gitea')).toBe(true);
  });

  test('a forge id is matched exactly, case included', () => {
    expect(isKnownForge('GitHub')).toBe(false);
    expect(isKnownForge('github ')).toBe(false);
  });

  test('the list handed out is a copy', () => {
    forgeIds().push('gitlab');

    expect(forgeIds()).toEqual(['github', 'forgejo']);
    expect(isKnownForge('gitlab')).toBe(false);
  });

  test('reset forgets a taught forge', () => {
    registerForgeCapabilities([{ forge: 'gitea' }]);
    resetForgeCapabilities();

    expect(isKnownForge('gitea')).toBe(false);
  });

  test('the list reads as prose, quoted', () => {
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
          servesRunningLog: true,
          advisorySource: 'dependabot',
        },
      },
    ]);

    expect(forgeLabelOf(id)).toBe('Odd');
    expect(forgeCan(id, 'servesRunningLog')).toBe(true);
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
      { forge: 'github', capabilities: { brandMark: null } },
    ]);

    expect(forgeBrandMarkOf('github')).toBeNull();
    expect(forgeBrandMarkOf('nowhere')).toBeNull();
  });

  test('a read without the field keeps what the page knew', () => {
    registerForgeCapabilities([
      { forge: 'github', capabilities: { label: 'GitHub' } },
    ]);

    expect(forgeBrandMarkOf('github')).toBe('github');
  });
});

describe('autoMergeManagerOf', () => {
  test('a forge nobody described is unknown, not the forge', () => {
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
      { forge: 'forgejo', capabilities: { autoMergeManager: 'unknown' } },
    ]);
    expect(autoMergeManagerOf('forgejo')).toBe('unknown');
  });

  test('forgesManagedBy lists only the forges that said so', () => {
    registerForgeCapabilities([
      { forge: 'c', capabilities: { autoMergeManager: 'unknown' } },
    ]);
    expect(forgesManagedBy('app')).toEqual(['forgejo']);
    expect(forgesManagedBy('forge')).toEqual(['github']);
  });
});
