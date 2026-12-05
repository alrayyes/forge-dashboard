// The one place the forge names map to what a page shows: the label, and the
// .forge-badge tone class that colours the pill, both taught by the API. A
// module of its own so a page that needs just these (webhooks, Main branches)
// doesn't pull in the filter module with them (#1366).

import type { Schema } from './data/api.js';

// What a forge says it can do, as the API sends it in each forge's health
// (components.schemas.ForgeCapabilities, which describes each field).
export type ForgeCapabilities = Schema<'ForgeCapabilities'>;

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

// Each forge's manager, as the server last said. Nothing is seeded: before a
// read every forge is unknown, and the page claims nothing about it.
let AUTO_MERGE_MANAGERS: Record<string, AutoMergeManager> = {};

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

// Which logo each forge has, as the slug the API sends in `brandMark`. Nothing
// is seeded. Keyed by the forge's id only to find the slug: the logo itself is
// chosen by the slug, never by the forge's name or label (#5698).
let BRAND_MARKS: Record<string, string | null> = {};

// The logo slug a forge says it has, or null when it has none or nobody
// described it: the page then shows no logo.
export function forgeBrandMarkOf(forge: string | undefined): string | null {
  return (forge && ownOf(BRAND_MARKS, forge)) || null;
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

// What a forge's advisories are, as a page needs it: where they come from, and
// what the source is called, and whether an unknown answer is worth saying only
// when the row names a reason. The label is empty when the server did not say:
// that names no source, and says nothing about the forge's advisories.
export type AdvisoryFacts = {
  source: string;
  label: string;
  unknownNeedsReason: boolean;
};

// Seeded, and overridden by what the API sends: the wording around an advisory
// stays here until the advisories' own change. A forge in neither has no
// entry, so a page says nothing about its advisories rather than guessing they
// read like GitHub's.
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

// The forges a page may offer or accept, in the order the server reports them.
// The one list the filters, the saved state and the WebMCP tools read instead
// of naming forges. Empty until the first read: nothing is known about a forge
// before the server says.
let FORGE_IDS: string[] = [];

// The label to show for a forge: its own name when nobody gave it one, which
// is also what a forge reads as before the first read.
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

// A forge id the server may send. The server's ids are lower case today, but
// the page doesn't rely on it: any word-like id passes, nothing else.
const FORGE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

// Whether forge is one the server reports. Before the first read nothing is
// reported, so a well-formed id passes: a saved filter or a link written for a
// forge must survive until the read can vouch for it, and the server answers
// for one it doesn't know.
export function isKnownForge(forge: unknown): forge is string {
  if (typeof forge !== 'string') return false;

  return FORGE_IDS.length === 0
    ? FORGE_ID.test(forge)
    : FORGE_IDS.includes(forge);
}

// The forges as an error message names them: "a", "b" or "c".
export function forgeListText(): string {
  const quoted = FORGE_IDS.map((f) => `"${f}"`);
  const last = quoted.pop();

  return quoted.length ? `${quoted.join(', ')} or ${last}` : (last ?? '');
}

// The label of each forge, as the server last said. Nothing is seeded.
export const FORGE_LABELS: Record<string, string> = {};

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
    if (f.capabilities && 'autoMergeManager' in f.capabilities)
      setOwn(
        AUTO_MERGE_MANAGERS,
        f.forge,
        parseAutoMergeManager(f.capabilities.autoMergeManager),
      );
    const mark = f.capabilities?.brandMark;
    if (mark !== undefined) setOwn(BRAND_MARKS, f.forge, mark);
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

// Forgets what reads taught. For tests: the
// registries are module state, and one test's forge must not leak into the
// next.
export function resetForgeCapabilities() {
  FORGE_IDS = [];
  AUTO_MERGE_MANAGERS = {};
  BRAND_MARKS = {};
  for (const k of Object.keys(ADVISORY_FACTS)) delete ADVISORY_FACTS[k];
  Object.assign(ADVISORY_FACTS, structuredClone(SEED_ADVISORY_FACTS));
  for (const k of Object.keys(FORGE_LABELS)) delete FORGE_LABELS[k];
  for (const k of Object.keys(BADGE_TONES)) delete BADGE_TONES[k];
  for (const k of Object.keys(STATUS_PAGES)) delete STATUS_PAGES[k];
  Object.assign(STATUS_PAGES, SEED_STATUS_PAGES);
}
