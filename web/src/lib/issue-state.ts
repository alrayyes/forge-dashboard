import type { Schema } from './data/api.js';

// What a pill does with the state the server read for the issue it names
// (components.schemas.IssueState in api/openapi.yaml). Only `closed` changes
// the pill. `unknown` means the state was not read, so it is drawn like an
// open one and never as closed.

export type IssueState = Schema<'IssueState'>;

/** True only for an issue the server read as closed. */
export const isClosedIssue = (state: IssueState | undefined) =>
  state === 'closed';

/** The word a closed pill shows, so the state is not carried by the strike-through alone. */
export const closedCue = (state: IssueState | undefined) =>
  isClosedIssue(state) ? 'closed' : undefined;

/** The clause a closed issue adds to a pill's accessible name, after the text it contains. */
export const stateClause = (state: IssueState | undefined) =>
  isClosedIssue(state) ? ', closed' : '';
