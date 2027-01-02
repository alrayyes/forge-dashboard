// What the Deployments tab says beside its rows: a forge it can't read, a
// permission it lacks, environments the server left out, and no deployments.

import type { Schema } from '#lib/data/api.js';
import { isOutage } from '#lib/data/forge-starting.js';
import type { Caused, CausedForges } from '#lib/data/live-control.js';
import { isRateLimited } from '#lib/data/rate-limit.js';
import { ago, formatTime } from '#lib/time.svelte.js';
import type { DeploymentBranch } from './deployments.js';

type Banner = {
  key: string;
  text: string;
  // Follows the text, before its full stop.
  link?: { text: string; href: string };
};

export type NotesInput = {
  branches: readonly DeploymentBranch[];
  rows: number;
  // The forges that record deployments, and the ones that don't.
  deploying: readonly string[];
  silent: readonly string[];
  forges: CausedForges;
  labelOf: (forge: string) => string;
  now: number;
};

export type Notes = {
  banners: Banner[];
  capped: string[];
  empty: string | null;
  // The forges whose rows are old.
  down: string[];
};

const SETTINGS = { text: 'Settings', href: '/settings.html#connections' };
const ALLOW = 'Allow “Deployments” for it in';

const list = new Intl.ListFormat('en-GB', { type: 'conjunction' });

function sinceWords(
  branches: readonly DeploymentBranch[],
  now: number,
): string {
  if (branches.every((b) => !b.environments))
    return 'so its deployments may be missing.';
  const newest = branches
    .map((b) => b.staleSince)
    .filter((at) => at !== null)
    .sort((a, b) => Date.parse(a) - Date.parse(b))
    .at(-1);
  return newest
    ? `so these are the deployments last read ${ago(newest, now)}.`
    : 'so these may be out of date.';
}

// A spent request limit or an outage, as one sentence.
function trouble(
  health: Caused | undefined,
  forge: string,
  { branches, labelOf, now }: NotesInput,
): string | null {
  if (!health) return null;
  const spent = (health.rateLimits ?? []).find((b) => isRateLimited(b, now));
  const down = isOutage({
    reachable: health.reachable ?? true,
    starting: health.starting,
    forge,
    errorKind: health.errorKind as Schema<'ForgeHealth'>['errorKind'],
  });
  if (!spent && !down) return null;
  const mine = branches.filter((b) => b.forge === forge);
  const since = sinceWords(mine, now);
  return spent
    ? `${labelOf(forge)}’s request limit is used up, ${since} They update after ${formatTime(spent.resetsAt, undefined, now)}.`
    : `${labelOf(forge)} can’t be read right now, ${since}`;
}

const errored = (
  branches: readonly DeploymentBranch[],
  error: NonNullable<DeploymentBranch['environmentsError']>,
) => branches.filter((b) => b.environmentsError === error);

function refusal(forge: string, input: NotesInput): Banner | null {
  const mine = input.branches.filter((b) => b.forge === forge);
  const refused = errored(mine, 'forbidden');
  if (refused.length === 0) return null;
  const what =
    refused.length === mine.length
      ? `deployments on ${input.labelOf(forge)}`
      : `the deployments of ${list.format(refused.map((b) => b.fullName))}`;
  return {
    key: `forbidden-${forge}`,
    text: `Forge Board may not read ${what}. ${ALLOW}`,
    link: SETTINGS,
  };
}

function unreadable(forge: string, input: NotesInput): Banner | null {
  const names = errored(input.branches, 'unreadable')
    .filter((b) => b.forge === forge)
    .map((b) => b.fullName);
  if (names.length === 0) return null;
  const them = names.length === 1 ? 'it' : 'them';
  return {
    key: `unreadable-${forge}`,
    text: `Couldn’t read the deployments of ${list.format(names)}, so what is shown for ${them} may be out of date or missing.`,
  };
}

function emptyText({ deploying, silent, labelOf }: NotesInput): string {
  const where = deploying.map(labelOf).join(' or ');
  const words = [
    `No deployments yet. An environment appears here once a workflow or a service deploys to it on ${where}.`,
  ];
  if (silent.length > 0) {
    const verb = silent.length === 1 ? 'doesn’t' : 'don’t';
    words.push(
      `${list.format(silent.map(labelOf))} ${verb} record deployments.`,
    );
  }
  return words.join(' ');
}

export function notesOf(input: NotesInput): Notes {
  const banners: Banner[] = [];
  const down: string[] = [];
  for (const forge of input.deploying) {
    const health = input.forges.find((f) => f.forge === forge);
    const text = trouble(health, forge, input);
    if (text) {
      down.push(forge);
      banners.push({ key: `down-${forge}`, text });
    }
    const more = [
      refusal(forge, input),
      text ? null : unreadable(forge, input),
    ];
    banners.push(...more.filter((b) => b !== null));
  }
  const capped = input.branches.flatMap((b) => {
    const envs = b.environments;
    return envs && envs.total > envs.items.length
      ? `${b.fullName} has ${envs.total} environments. ${envs.items.length} are shown: failed and waiting ones first, then the ones used last.`
      : [];
  });
  const empty =
    input.rows === 0 && banners.length === 0 ? emptyText(input) : null;
  return { banners, capped, empty, down };
}
