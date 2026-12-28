// The one place the forge names map to what a page shows: the label, and the
// .forge-badge tone class that colours the pill, both taught by the API. A
// module of its own so a page that needs just these (webhooks, Main branches)
// doesn't pull in the filter module with them (#1366).

import { createSubscriber } from 'svelte/reactivity';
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

// Redraws whatever shows a forge's name or logo when a read changes one: a
// page with a read of its own can draw before the dashboard read has named the
// forges (#8511). Outside a component it does nothing.
let redraw: (() => void) | undefined;
const watchNames = createSubscriber((update) => {
  redraw = update;
  return () => {
    redraw = undefined;
  };
});

// The logo slug a forge says it has, or null when it has none or nobody
// described it: the page then shows no logo.
export function forgeBrandMarkOf(forge: string | undefined): string | null {
  watchNames();
  return (forge && ownOf(BRAND_MARKS, forge)) || null;
}

// Who manages auto-merge on forge: unknown for one nobody described.
export function autoMergeManagerOf(
  forge: string | undefined,
): AutoMergeManager {
  return (forge && ownOf(AUTO_MERGE_MANAGERS, forge)) || 'unknown';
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

// Each forge's advisory facts, as the server last said. Nothing is seeded: a
// forge no read has described has no entry, so a page says nothing about its
// advisories rather than guessing.
const ADVISORY_FACTS: Record<string, AdvisoryFacts> = {};

// The advisory source's name as the server sent it, or '' when it didn't.
export function advisorySourceLabelOf(forge: string): string {
  return advisoryFactsOf(forge)?.label ?? '';
}

export function advisoryFactsOf(forge: string): AdvisoryFacts | undefined {
  return ownOf(ADVISORY_FACTS, forge);
}

// Whether each forge's notifications can mark a row, as the server last said.
const NOTIFICATION_MARKS: Record<string, boolean> = {};

// Whether any forge the server reports can mark a row as needing the account.
// Yes until it is known that none can: before a read, and for a forge that was
// not described.
export function canMarkRows(): boolean {
  return (
    FORGE_IDS.length === 0 ||
    FORGE_IDS.some((forge) => ownOf(NOTIFICATION_MARKS, forge) !== false)
  );
}

// The forges a page may offer or accept, in the order the server reports them.
// The one list the filters and the saved state read instead of naming forges. Empty until the first read: nothing is known about a forge
// before the server says.
let FORGE_IDS: string[] = [];

// The label to show for a forge: its own name when nobody gave it one, which
// is also what a forge reads as before the first read.
export function forgeLabelOf(forge: string): string {
  watchNames();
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
  // A read that teaches a forge redraws whoever listed them (#8857).
  watchNames();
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

// The label of each forge, as the server last said. Nothing is seeded.
export const FORGE_LABELS: Record<string, string> = {};

// Each forge's public status page, as the server last said. Nothing is seeded.
// A forge with none, or one never heard of, has no link.
const STATUS_PAGES: Record<string, string> = {};

// The tones the stylesheet draws. The server may add one; this page shows the
// neutral badge until it has a colour for it.
const TONE_CLASSES: string[] = ['slate', 'orange'];

// Each forge's badge tone, as the server last sent it. Nothing is seeded: a
// badge is drawn from a read, and one drawn before it is neutral.
const BADGE_TONES: Record<string, string> = {};

// Whether each forge counts requests, as the server last said
// (capabilities.rateLimitKind). Nothing is seeded.
const RATE_LIMIT_KINDS: Record<string, string> = {};

// What the forge says about its request limit: "limited", "unlimited",
// "unreported", or undefined for one nobody described.
export function rateLimitKindOf(forge: string): string | undefined {
  return ownOf(RATE_LIMIT_KINDS, forge);
}

// Where to link a forge's own status report, or '' when it has none.
export function statusPageUrlOf(forge: string): string {
  return ownOf(STATUS_PAGES, forge) ?? '';
}

// Files one forge's capabilities in each registry that has a slot for them.
function learnCapabilities(forge: string, c: Partial<ForgeCapabilities>) {
  if (c.label) setOwn(FORGE_LABELS, forge, c.label);
  if (typeof c.badgeTone === 'string') setOwn(BADGE_TONES, forge, c.badgeTone);
  if (typeof c.statusPageUrl === 'string')
    setOwn(STATUS_PAGES, forge, c.statusPageUrl);
  if (typeof c.rateLimitKind === 'string')
    setOwn(RATE_LIMIT_KINDS, forge, c.rateLimitKind);
  if (typeof c.notificationMarks === 'boolean')
    setOwn(NOTIFICATION_MARKS, forge, c.notificationMarks);
  if ('autoMergeManager' in c)
    setOwn(
      AUTO_MERGE_MANAGERS,
      forge,
      parseAutoMergeManager(c.autoMergeManager),
    );
  if (c.brandMark !== undefined) setOwn(BRAND_MARKS, forge, c.brandMark);
  if (c.advisorySource) {
    setOwn(ADVISORY_FACTS, forge, {
      source: c.advisorySource,
      label: c.advisorySourceLabel ?? '',
      unknownNeedsReason: c.advisoryUnknownNeedsReason ?? false,
    });
  }
}

// Learns the labels from the forge entries of a dashboard or Main branches
// answer. Every read calls it, so a forge added server-side shows its name
// without a change here.
export function registerForgeCapabilities(
  forges:
    | readonly { forge: string; capabilities?: Partial<ForgeCapabilities> }[]
    | undefined,
) {
  const before = namesAndMarks();
  for (const f of forges ?? []) {
    if (f.forge && !FORGE_IDS.includes(f.forge)) FORGE_IDS.push(f.forge);
    if (f.capabilities) learnCapabilities(f.forge, f.capabilities);
  }
  // Only on a change: every poll teaches the same again.
  if (namesAndMarks() !== before) redraw?.();
}

const namesAndMarks = () =>
  JSON.stringify([FORGE_IDS, FORGE_LABELS, BRAND_MARKS]);

// Forgets what reads taught. For tests: the registries are module state, and
// one test's forge must not leak into the next.
export function resetForgeCapabilities() {
  FORGE_IDS = [];
  AUTO_MERGE_MANAGERS = {};
  BRAND_MARKS = {};
  for (const k of Object.keys(ADVISORY_FACTS)) delete ADVISORY_FACTS[k];
  for (const k of Object.keys(FORGE_LABELS)) delete FORGE_LABELS[k];
  for (const k of Object.keys(BADGE_TONES)) delete BADGE_TONES[k];
  for (const k of Object.keys(STATUS_PAGES)) delete STATUS_PAGES[k];
  for (const k of Object.keys(RATE_LIMIT_KINDS)) delete RATE_LIMIT_KINDS[k];
  for (const k of Object.keys(NOTIFICATION_MARKS)) delete NOTIFICATION_MARKS[k];
}
