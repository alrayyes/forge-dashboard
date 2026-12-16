// Which issue and pull request numbers on Release history and Main branches
// are done, so they are drawn struck through (#6151). One request carries up
// to 200 numbers, and the server answers from what it already holds without
// asking a forge (POST /api/v1/references/states). An item it knows nothing
// of comes back `unknown`, which is drawn like an open one: only `closed` and
// `merged` change a number.

import type { Schema } from './data/api.js';

export type ReferenceAsk = Schema<'ReferenceRef'>;
export type ReferenceStateName = Schema<'ReferenceState'>['state'];

// The API's own limit for one request.
const CHUNK = 200;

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
    const body = (await res.json()) as { items?: unknown };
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
    if (repo && Number.isInteger(number) && number > 0)
      asks.push({ forge: forge as ReferenceAsk['forge'], repo, number });
  }
  return asks;
}
