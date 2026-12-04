// The one place the forge names map to what a page shows: the label, and the
// .forge-badge tone class that colours the pill, both taught by the API. A
// module of its own so a page that needs just these (webhooks, Main branches)
// doesn't pull in the filter module with them (#1366).

import type { Schema } from './data/api.js';

// What a forge says it can do, as the API sends it in each forge's health
// (components.schemas.ForgeCapabilities, which describes each field).
export type ForgeCapabilities = Schema<'ForgeCapabilities'>;

export type ForgeFlag =
  | 'servesRunningLog'
  | 'serverLogExcerpts'
  | 'approvalGatedRuns';

const FLAGS: ForgeFlag[] = [
  'servesRunningLog',
  'serverLogExcerpts',
  'approvalGatedRuns',
];

// Who manages auto-merge on a forge, for wording with no pull request at hand.
// `unknown` is a real answer, not a no: it never reads as the forge, and the
// page says nothing that assumes either. The server's list is open, so every
// other token reads unknown too.
export type AutoMergeManager = 'app' | 'forge' | 'unknown';

// The one place a server token becomes a manager. A new token changes only
// this function.
export function parseAutoMergeManager(value: unknown): AutoMergeManager {
  return value === 'app' || value === 'forge' ? value : 'unknown';
}

const SEED_AUTO_MERGE_MANAGERS: Record<string, AutoMergeManager> = {
  github: 'forge',
  forgejo: 'app',
};

let AUTO_MERGE_MANAGERS: Record<string, AutoMergeManager> = {
  ...SEED_AUTO_MERGE_MANAGERS,
};

// The flags of the two shipped forges, so a page that asks before the first
// read behaves as it will after it. tests/generated/forge-capabilities.json
// is the Go table; forges.test.ts keeps the two equal.
const SEED_FLAGS: Record<string, Partial<Record<ForgeFlag, boolean>>> = {
  github: {
    servesRunningLog: false,
    serverLogExcerpts: false,
    approvalGatedRuns: true,
  },
  forgejo: {
    servesRunningLog: true,
    serverLogExcerpts: true,
    approvalGatedRuns: false,
  },
};

// The value a registry holds for key, never one inherited from
// Object.prototype: a forge id comes from the server, and `constructor` or
// `__proto__` must read as a forge nobody described.
export function ownOf<T>(
  registry: Record<string, T>,
  key: string,
): T | undefined {
  return Object.hasOwn(registry, key) ? registry[key] : undefined;
}

// Writes key as an own property. A plain `registry[key] = value` with key
// `__proto__` reassigns the registry's prototype instead.
export function setOwn<T>(registry: Record<string, T>, key: string, value: T) {
  Object.defineProperty(registry, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

let FORGE_FLAGS = structuredClone(SEED_FLAGS);

// Whether forge can do what flag names. False for a forge never heard of or
// not named: behaviour comes from here, never from the forge's name.
export function forgeCan(forge: string | undefined, flag: ForgeFlag): boolean {
  return !!forge && ownOf(FORGE_FLAGS, forge)?.[flag] === true;
}

// Which logo each forge has, as the slug the API sends in `brandMark`. Seeded
// for the two shipped forges and overridden by a read. Keyed by the forge's id
// only to find the slug: the logo itself is chosen by the slug, never by the
// forge's name or label (#5698).
const SEED_BRAND_MARKS: Record<string, string | null> = {
  github: 'github',
  forgejo: 'forgejo',
};

let BRAND_MARKS: Record<string, string | null> = { ...SEED_BRAND_MARKS };

// The logo slug a forge says it has, or null when it has none or nobody
// described it: the page then shows no logo.
export function forgeBrandMarkOf(forge: string | undefined): string | null {
  return (forge && ownOf(BRAND_MARKS, forge)) || null;
}

const SEED_RATE_LIMIT_MODELS: Record<string, string> = {
  github: 'graphql_and_rest',
  forgejo: 'rest',
};

let RATE_LIMIT_MODELS = { ...SEED_RATE_LIMIT_MODELS };

// How a forge budgets requests, or '' for one nobody described. A read that
// names a forge without a model keeps what the page learned, like the flags:
// the API always sends one, so only a partial payload takes that path.
export function rateLimitModelOf(forge: string | undefined): string {
  return (forge && ownOf(RATE_LIMIT_MODELS, forge)) || '';
}

// Each forge's page on its own request budget, seeded and overridden like the
// status pages. A forge with none, or one never heard of, has no entry, so the
// explanation shows no link rather than another forge's.
const SEED_RATE_LIMIT_DOCS: Record<string, string> = {
  github:
    'https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api',
};

let RATE_LIMIT_DOCS: Record<string, string> = { ...SEED_RATE_LIMIT_DOCS };

// Where to read a forge's rules for its request budget, or '' when it has none.
export function rateLimitDocsUrlOf(forge: string | undefined): string {
  return (forge && ownOf(RATE_LIMIT_DOCS, forge)) || '';
}

// The forges, in display order, that can do what flag names.
export function forgesWhere(flag: ForgeFlag): string[] {
  return FORGE_IDS.filter((f) => forgeCan(f, flag));
}

// Who manages auto-merge on forge: unknown for one nobody described.
export function autoMergeManagerOf(
  forge: string | undefined,
): AutoMergeManager {
  return (forge && ownOf(AUTO_MERGE_MANAGERS, forge)) || 'unknown';
}

// The forges, in display order, whose auto-merge manager is manager.
export function forgesManagedBy(manager: AutoMergeManager): string[] {
  return FORGE_IDS.filter((f) => autoMergeManagerOf(f) === manager);
}

// What a forge said about a flag: undefined when it never did, so a caller can
// keep a safe default for a forge nobody described.
export function forgeFlag(
  forge: string | undefined,
  flag: ForgeFlag,
): boolean | undefined {
  return forge ? ownOf(FORGE_FLAGS, forge)?.[flag] : undefined;
}

// What a forge's advisories are, as a page needs it: where they come from, and
// what the source is called, and whether an unknown answer is worth saying only
// when the row names a reason. The label is empty when the server did not say:
// that names no source, and says nothing about the forge's advisories.
export type AdvisoryFacts = {
  source: string;
  label: string;
  unknownNeedsReason: boolean;
};

// Seeded like the labels, and overridden by what the API sends. A forge in
// neither has no entry, so a page says nothing about its advisories rather than
// guessing they read like GitHub's.
const SEED_ADVISORY_FACTS: Record<string, AdvisoryFacts> = {
  github: {
    source: 'dependabot',
    label: 'Dependabot',
    unknownNeedsReason: false,
  },
  forgejo: { source: 'osv', label: 'OSV', unknownNeedsReason: true },
};

const ADVISORY_FACTS: Record<string, AdvisoryFacts> =
  structuredClone(SEED_ADVISORY_FACTS);

// The advisory source's name as the server sent it, or '' when it didn't.
export function advisorySourceLabelOf(forge: string): string {
  return advisoryFactsOf(forge)?.label ?? '';
}

export function advisoryFactsOf(forge: string): AdvisoryFacts | undefined {
  return ownOf(ADVISORY_FACTS, forge);
}

// Which images a forge's text may embed, and how the server must fetch them
// (#4156). `hosts` are the fixed public hosts, reached over https on the
// default port; empty means the item's own instance, whatever origin its
// repository lives on. `signedAttachmentPrefix` is the address prefix of an
// attachment the forge serves only at a signed link the server finds in the
// item's rendered body, so the page must name the item; absent when none is.
// The server holds the same rules and is the one that enforces them.
export type ImagePolicy = {
  hosts: readonly string[];
  signedAttachmentPrefix?: string;
};

const SEED_IMAGE_POLICIES: Record<string, ImagePolicy> = {
  github: {
    hosts: [
      'github.com',
      'user-images.githubusercontent.com',
      'private-user-images.githubusercontent.com',
      'raw.githubusercontent.com',
      'gist.githubusercontent.com',
    ],
    signedAttachmentPrefix: 'https://github.com/user-attachments/',
  },
  forgejo: { hosts: [] },
};

const IMAGE_POLICIES: Record<string, ImagePolicy> =
  structuredClone(SEED_IMAGE_POLICIES);

// The image rules of forge, or undefined for one nobody described: its images
// are then never asked for.
export function imagePolicyOf(forge: string): ImagePolicy | undefined {
  return ownOf(IMAGE_POLICIES, forge);
}

export function registerImagePolicy(forge: string, policy: ImagePolicy) {
  setOwn(IMAGE_POLICIES, forge, policy);
}

// The label of each forge. Seeded with the two forges the app ships with, so a
// page that asks before the first read of the API, or a read whose forge entry
// carries no capabilities, still names them. A read's capabilities override
// these, and a forge added server-side shows its name through them; one this
// table has never heard of falls back to its id.
const SEED_LABELS: Record<string, string> = {
  github: 'GitHub',
  forgejo: 'Forgejo',
};

// The forges a page may offer or accept, in display order: the two shipped
// ones, then any the server reports. The one list the filters, the saved
// state and the WebMCP tools read instead of naming github and forgejo.
const SEED_FORGE_IDS = ['github', 'forgejo'];

let FORGE_IDS = [...SEED_FORGE_IDS];

// The label to show for a forge: its own name when nobody gave it one.
export function forgeLabelOf(forge: string): string {
  return ownOf(FORGE_LABELS, forge) || forge;
}

// The CSS class for a forge's badge, from the tone the server sent for it, or
// '' for the neutral badge: a forge with no tone, an unknown one, a tone this
// page has never heard of, or a forge no read has named yet.
export function forgeToneClassOf(forge: string): string {
  const tone = ownOf(BADGE_TONES, forge);
  return tone && TONE_CLASSES.includes(tone) ? `tone-${tone}` : '';
}

export function forgeIds(): string[] {
  return [...FORGE_IDS];
}

export function isKnownForge(forge: unknown): forge is string {
  return typeof forge === 'string' && FORGE_IDS.includes(forge);
}

// The forges as an error message names them: "a", "b" or "c".
export function forgeListText(): string {
  const quoted = FORGE_IDS.map((f) => `"${f}"`);
  const last = quoted.pop();

  return quoted.length ? `${quoted.join(', ')} or ${last}` : (last ?? '');
}

export const FORGE_LABELS: Record<string, string> = { ...SEED_LABELS };

// Each forge's public status page, seeded and overridden like the labels. A
// forge with none, or one never heard of, has no entry.
const SEED_STATUS_PAGES: Record<string, string> = {
  github: 'https://www.githubstatus.com/',
};

const STATUS_PAGES: Record<string, string> = { ...SEED_STATUS_PAGES };

// The tones the stylesheet draws. The server may add one; this page shows the
// neutral badge until it has a colour for it.
const TONE_CLASSES: string[] = ['slate', 'orange'];

// Each forge's badge tone, as the server last sent it. Nothing is seeded: a
// badge is drawn from a read, and one drawn before it is neutral.
const BADGE_TONES: Record<string, string> = {};

// Where to link a forge's own status report, or '' when it has none.
export function statusPageUrlOf(forge: string): string {
  return ownOf(STATUS_PAGES, forge) ?? '';
}

// Learns the labels from the forge entries of a dashboard or Main branches
// answer. Every read calls it, so a forge added server-side shows its name
// without a change here.
export function registerForgeCapabilities(
  forges:
    | readonly { forge: string; capabilities?: Partial<ForgeCapabilities> }[]
    | undefined,
) {
  for (const f of forges ?? []) {
    if (f.forge && !FORGE_IDS.includes(f.forge)) FORGE_IDS.push(f.forge);
    const label = f.capabilities?.label;
    if (label) setOwn(FORGE_LABELS, f.forge, label);
    const tone = f.capabilities?.badgeTone;
    if (typeof tone === 'string') setOwn(BADGE_TONES, f.forge, tone);
    const statusPage = f.capabilities?.statusPageUrl;
    if (typeof statusPage === 'string')
      setOwn(STATUS_PAGES, f.forge, statusPage);
    const flags = { ...ownOf(FORGE_FLAGS, f.forge) };
    for (const flag of FLAGS) {
      const v = f.capabilities?.[flag];
      if (typeof v === 'boolean') flags[flag] = v;
    }
    if (f.capabilities) setOwn(FORGE_FLAGS, f.forge, flags);
    if (f.capabilities && 'autoMergeManager' in f.capabilities)
      setOwn(
        AUTO_MERGE_MANAGERS,
        f.forge,
        parseAutoMergeManager(f.capabilities.autoMergeManager),
      );
    const mark = f.capabilities?.brandMark;
    if (mark !== undefined) setOwn(BRAND_MARKS, f.forge, mark);
    const model = f.capabilities?.rateLimitModel;
    if (model) setOwn(RATE_LIMIT_MODELS, f.forge, model);
    const docs = f.capabilities?.rateLimitDocsUrl;
    if (typeof docs === 'string') setOwn(RATE_LIMIT_DOCS, f.forge, docs);
    const hosts = f.capabilities?.imageHosts;
    if (Array.isArray(hosts)) {
      const prefix = f.capabilities?.signedAttachmentPrefix;
      setOwn(IMAGE_POLICIES, f.forge, {
        hosts: [...hosts],
        ...(prefix ? { signedAttachmentPrefix: prefix } : {}),
      });
    }
    const source = f.capabilities?.advisorySource;
    if (source) {
      setOwn(ADVISORY_FACTS, f.forge, {
        source,
        label: f.capabilities?.advisorySourceLabel ?? '',
        unknownNeedsReason: f.capabilities?.advisoryUnknownNeedsReason ?? false,
      });
    }
  }
}

// Forgets what reads taught and restores the seeded forges. For tests: the
// registries are module state, and one test's forge must not leak into the
// next.
export function resetForgeCapabilities() {
  FORGE_IDS = [...SEED_FORGE_IDS];
  FORGE_FLAGS = structuredClone(SEED_FLAGS);
  AUTO_MERGE_MANAGERS = { ...SEED_AUTO_MERGE_MANAGERS };
  BRAND_MARKS = { ...SEED_BRAND_MARKS };
  RATE_LIMIT_MODELS = { ...SEED_RATE_LIMIT_MODELS };
  RATE_LIMIT_DOCS = { ...SEED_RATE_LIMIT_DOCS };
  for (const k of Object.keys(ADVISORY_FACTS)) delete ADVISORY_FACTS[k];
  Object.assign(ADVISORY_FACTS, structuredClone(SEED_ADVISORY_FACTS));
  for (const k of Object.keys(FORGE_LABELS)) delete FORGE_LABELS[k];
  Object.assign(FORGE_LABELS, SEED_LABELS);
  for (const k of Object.keys(IMAGE_POLICIES)) delete IMAGE_POLICIES[k];
  Object.assign(IMAGE_POLICIES, structuredClone(SEED_IMAGE_POLICIES));
  for (const k of Object.keys(BADGE_TONES)) delete BADGE_TONES[k];
  for (const k of Object.keys(STATUS_PAGES)) delete STATUS_PAGES[k];
  Object.assign(STATUS_PAGES, SEED_STATUS_PAGES);
}
