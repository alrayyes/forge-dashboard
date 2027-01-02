/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { replacementsFor, USER_DOCS } from './docs-list';

// "When a forge can't be reached" quotes what the board and the Forge status
// dialog say. Each quote is checked in the code that says it and on the page,
// so a change to either fails here until the other follows.
const SLUG = 'when-a-forge-cant-be-reached';
const root = join(import.meta.dir, '..', '..', '..', '..');
const flat = readFileSync(join(root, 'docs', `${SLUG}.md`), 'utf8').replace(
  /\s+/g,
  ' ',
);
const source = (path: string) => readFileSync(join(root, path), 'utf8');

const DETAILS = 'web/src/lib/data/live-details.ts';
const DIALOG = 'web/src/lib/LiveDetails.svelte';
const CONTROL = 'web/src/lib/data/live-control.ts';
const NOTICE =
  'web/src/lib/features/forge-health/earlier-data-notice.component.ts';

// [what the quote is, the file that says it, the text in that file, the text
// on the page].
const QUOTES: [string, string, string, string][] = [
  [
    'the notice for a forge that has not answered',
    NOTICE,
    "isn't answering yet, so rows marked Earlier data may be an earlier answer from 10m ago, and no action can run on them until it does.",
    "isn't answering yet, so rows marked Earlier data may be an earlier answer from 10m ago, and no action can run on them until it does.",
  ],
  [
    "the words on a queued row's chip",
    'web/src/lib/data/earlier-data.ts',
    "EARLIER_DATA_LABEL = 'Earlier data'",
    'the chip says **Earlier data**',
  ],
  [
    'the chip on a row',
    'web/src/lib/wait-chip.ts',
    "label: 'Waiting for the forge',\n    detail: EARLIER_DATA_LABEL",
    'one chip, **Waiting for the forge**, with **Earlier data**',
  ],
  [
    'the notice after a restart',
    'web/src/lib/data/earlier-data.ts',
    'is starting up, so rows marked ${EARLIER_DATA_LABEL} are saved',
    'the dashboard is starting up and the rows are saved until the forge answers',
  ],
  [
    'the notice after a reconnect',
    'web/src/lib/data/earlier-data.ts',
    'is reading ${named(c.starting)} again, so rows marked ${EARLIER_DATA_LABEL} are saved',
    'the notice says instead that the dashboard is reading the forge again',
  ],
  [
    'the message when a forge answers again',
    'web/src/lib/data/snapshot-page.ts',
    '${label} is reachable again, actions available',
    '"{forge} is reachable again, actions available"',
  ],
  ['the dialog title', DIALOG, 'title="Forge status"', '**Forge status**'],
  [
    'the outage state',
    CONTROL,
    "NOT_REACHABLE = 'not reachable'",
    '**Not reachable**',
  ],
  ['the server error state', CONTROL, "words: 'degraded'", '**Degraded**'],
  [
    'the rejected token state',
    CONTROL,
    "words: 'token rejected'",
    '**Token rejected**',
  ],
  ['the wrong address state', CONTROL, "words: 'wrong URL'", '**Wrong URL**'],
  [
    'the expired sign-in state',
    CONTROL,
    "words: 'sign-in expired'",
    '**Sign-in expired**',
  ],
  [
    'the retry sentence',
    DETAILS,
    "unreachable: 'Retrying automatically.'",
    '"Retrying automatically."',
  ],
  [
    'the token sentence',
    DETAILS,
    "unauthorized: 'Reconnect the account in Settings.'",
    '"Reconnect the account in Settings."',
  ],
  [
    'the address sentence',
    DETAILS,
    "not_found: 'Check the instance URL in Settings.'",
    '"Check the instance URL in Settings."',
  ],
  [
    'the sign-in button',
    DIALOG,
    '<button type="button" onclick={onsignin}>Sign in</button>',
    'and offers the button **Sign in**',
  ],
  [
    'the age line',
    DETAILS,
    '`Showing data from ${ago}`',
    '"Showing data from"',
  ],
  [
    'the Retry name',
    DIALOG,
    'aria-label="Retry {forgeLabelOf(row.forge)}"',
    'named "Retry" with the forge\'s name after it',
  ],
  [
    'the status page link',
    DIALOG,
    '{forgeLabelOf(row.forge)} status page<span',
    '"{forge} status page"',
  ],
  [
    'the incident line',
    DETAILS,
    '`${label} reports an incident: ${incidents.join',
    '"{forge} reports an incident:"',
  ],
  ['the affected parts', DETAILS, 'Affects: ${components.join', '"Affects:"'],
  [
    'the trouble line',
    DETAILS,
    '`${label} reports trouble with: ',
    '"{forge} reports trouble with:"',
  ],
  [
    'the count when all show older data',
    DETAILS,
    '`All ${stale} repositories show older data.`',
    '"All 3 repositories show older data."',
  ],
  [
    'the count when some do',
    DETAILS,
    "'repositories show'} older data.`",
    '"2 repositories show older data."',
  ],
  [
    'the freshest read',
    DETAILS,
    '`The freshest read was ${time(f.freshestReadAt)}.`',
    '"The freshest read was"',
  ],
  [
    'the last failed refresh',
    DIALOG,
    '<summary>Last failed refresh</summary>',
    '**Last failed refresh**',
  ],
  ['what was asked', DETAILS, "term: 'Asked'", 'what was asked'],
  ['how it failed', DETAILS, "term: 'How it failed'", 'how it failed'],
  [
    'when the rows were last read',
    DETAILS,
    "term: 'Rows last read'",
    'when the rows were last read',
  ],
];

describe("the When a forge can't be reached page", () => {
  test('is a page of the fix group, listed under the old address', () => {
    expect(USER_DOCS.find((d) => d.slug === SLUG)?.group).toBe('fix');
    expect(
      replacementsFor('pull-request-actions').map((d) => d.slug),
    ).toContain(SLUG);
  });

  for (const [what, file, inCode] of QUOTES) {
    test(`the code says ${what}`, () => {
      expect(source(file)).toContain(inCode);
    });
  }

  for (const [what, , , onPage] of QUOTES) {
    test(`the page quotes ${what}`, () => {
      expect(flat).toContain(onPage);
    });
  }
});
