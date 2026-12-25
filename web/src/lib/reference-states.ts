// Which issue and pull request numbers on Release history and Main branches
// are done, so they are drawn struck through (#6151). One request carries up
// to 200 numbers, and the server answers from what it already holds without
// asking a forge (POST /api/v1/references/states). An item it knows nothing
// of comes back `unknown`, which is drawn like an open one: only `closed` and
// `merged` change a number.

import type { Schema, Unchecked } from './data/api.js';

export type ReferenceAsk = Schema<'ReferenceRef'>;
export type ReferenceStateName = Schema<'ReferenceState'>['state'];

// The API's own limit for one request.
const CHUNK = 200;

// The API's limits for one item: a number from 1 to 2147483647 and a repo
// name of up to 200 characters. One item outside them makes the server refuse
// the whole request, so such an item is dropped before it is sent (#7664).
const MAX_NUMBER = 2147483647;
const MAX_REPO = 200;

/** Whether the API would take this item. */
const isAskable = (a: Pick<ReferenceAsk, 'repo' | 'number'>) =>
  Number.isInteger(a.number) &&
  a.number >= 1 &&
  a.number <= MAX_NUMBER &&
  a.repo.length >= 1 &&
  a.repo.length <= MAX_REPO;

const STATES: readonly string[] = ['open', 'closed', 'merged', 'unknown'];

export const referenceStateKey = (
  a: Pick<ReferenceAsk, 'forge' | 'repo' | 'number'>,
) => `${a.forge}:${a.repo.toLowerCase()}#${a.number}`;

/** The word a struck number says, so the state is not carried by the strike alone. */
export const stateWord = (state: ReferenceStateName | undefined) =>
  state === 'closed' || state === 'merged' ? state : undefined;

/**
 * The accessible name of a number: its text, then the state of a done item,
 * then, on a page where the repository is not in the text, where it is.
 * A number that is not done keeps the name it had.
 */
export function referenceName(
  text: string,
  state: ReferenceStateName | undefined,
  repo?: string,
): string {
  const word = stateWord(state);
  if (!repo) return word ? `${text}, ${word}` : text;
  return word
    ? `${text}, ${word}, in ${repo}, open details`
    : `${text} in ${repo}, open details`;
}

async function readChunk(
  items: ReferenceAsk[],
  fetchFn: typeof fetch,
): Promise<Schema<'ReferenceState'>[]> {
  try {
    const res = await fetchFn('/api/v1/references/states', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        items,
      } satisfies Schema<'ReferenceStatesRequest'>),
    });
    if (!res.ok) return [];
    const body = (await res.json()) as Unchecked<'ReferenceStates'>;
    return Array.isArray(body.items) ? (body.items as never[]) : [];
  } catch {
    // A request that failed leaves the numbers plain.
    return [];
  }
}

/**
 * The state of every number asked, each asked once, in as few requests as the
 * limit allows. Nothing is sent for an empty list. A number whose answer did
 * not come, or is not one the contract names, is missing from the map and is
 * drawn plain.
 */
export async function readReferenceStates(
  asks: ReferenceAsk[],
  fetchFn: typeof fetch = fetch,
): Promise<Map<string, ReferenceStateName>> {
  const unique = new Map<string, ReferenceAsk>();
  for (const a of asks) {
    if (!isAskable(a)) continue;
    const item = { forge: a.forge, repo: a.repo, number: a.number };
    unique.set(referenceStateKey(item), item);
  }
  const list = [...unique.values()];
  const states = new Map<string, ReferenceStateName>();
  const chunks: ReferenceAsk[][] = [];
  for (let i = 0; i < list.length; i += CHUNK)
    chunks.push(list.slice(i, i + CHUNK));
  const answers = await Promise.all(chunks.map((c) => readChunk(c, fetchFn)));
  for (const answer of answers)
    for (const got of answer) {
      if (
        got &&
        typeof got === 'object' &&
        typeof got.repo === 'string' &&
        typeof got.number === 'number' &&
        STATES.includes(got.state)
      )
        states.set(referenceStateKey(got), got.state);
    }
  return states;
}

const STRUCK_CLASS = 'ref-struck';

type MarkableLink = Pick<
  HTMLAnchorElement,
  'getAttribute' | 'setAttribute' | 'textContent'
> & { classList: Pick<DOMTokenList, 'add'> };

/**
 * Draws the done numbers among already rendered links struck through and
 * names their state. A link is one that carries the repository and number as
 * `data-ref-repo` and `data-ref-number`. Release notes are rendered
 * Markdown, so this works on their links in place.
 */
export function markReferences(
  links: Iterable<MarkableLink>,
  forge: string,
  states: ReadonlyMap<string, ReferenceStateName>,
): void {
  for (const link of links) {
    const repo = link.getAttribute('data-ref-repo');
    const number = Number(link.getAttribute('data-ref-number'));
    if (!repo || !Number.isInteger(number)) continue;
    const state = states.get(
      referenceStateKey({
        forge: forge as ReferenceAsk['forge'],
        repo,
        number,
      }),
    );
    if (!stateWord(state)) continue;
    link.classList.add(STRUCK_CLASS);
    link.setAttribute(
      'aria-label',
      referenceName((link.textContent ?? '').trim(), state),
    );
  }
}

/** The numbers among rendered links, for one request. */
export function askedBy(
  links: Iterable<Pick<HTMLAnchorElement, 'getAttribute'>>,
  forge: string,
): ReferenceAsk[] {
  const asks: ReferenceAsk[] = [];
  for (const link of links) {
    const repo = link.getAttribute('data-ref-repo');
    const number = Number(link.getAttribute('data-ref-number'));
    if (repo && isAskable({ repo, number }))
      asks.push({ forge: forge as ReferenceAsk['forge'], repo, number });
  }
  return asks;
}

/**
 * Remembers which numbers a page has asked about, so none is asked twice and a
 * poll or a re-render sends only the new ones. A number whose answer did not
 * come, or came back `unknown`, is handed out once more by `retry`, which a
 * page calls after a longer wait or when it becomes visible again (#7664).
 */
export function createAskLedger() {
  const asked = new Set<string>();
  const retried = new Set<string>();
  const pending = new Map<string, ReferenceAsk>();
  return {
    /** The valid numbers among `asks` that were never handed out. */
    take(asks: ReferenceAsk[]): ReferenceAsk[] {
      const out: ReferenceAsk[] = [];
      for (const a of asks) {
        const key = referenceStateKey(a);
        if (!isAskable(a) || asked.has(key)) continue;
        asked.add(key);
        out.push(a);
      }
      return out;
    },
    /** Notes which of the numbers just asked got no usable answer. */
    record(
      sent: ReferenceAsk[],
      states: ReadonlyMap<string, ReferenceStateName>,
    ) {
      for (const a of sent) {
        const key = referenceStateKey(a);
        const state = states.get(key);
        if (state && state !== 'unknown') pending.delete(key);
        else if (!retried.has(key)) pending.set(key, a);
      }
    },
    /** The numbers to ask a second and last time. */
    retry(): ReferenceAsk[] {
      const out = [...pending.values()];
      for (const key of pending.keys()) retried.add(key);
      pending.clear();
      return out;
    },
  };
}
