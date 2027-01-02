/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CHECK_STATE_LABELS,
  type RunLinkKind,
  runLinkText,
} from '#lib/data/pipeline-checks.js';
import { CI_LABELS } from '#lib/features/rows/index.js';
import { replacementsFor, USER_DOCS } from './docs-list';

// "Read the pipeline panel" quotes the words the panel and its run button
// draw. A wording change in the code fails here until the page says the same.
const SLUG = 'read-the-pipeline-panel';
const root = join(import.meta.dir, '..', '..', '..', '..');
const flat = readFileSync(join(root, 'docs', `${SLUG}.md`), 'utf8').replace(
  /\s+/g,
  ' ',
);
const said = (word: string) => expect(flat).toContain(`**${word}**`);
const source = (path: string) => readFileSync(join(root, path), 'utf8');

describe('the Read the pipeline panel page', () => {
  test('is a page of the understand group, listed under the old address', () => {
    expect(USER_DOCS.find((d) => d.slug === SLUG)?.group).toBe('understand');
    expect(
      replacementsFor('pull-request-actions').map((d) => d.slug),
    ).toContain(SLUG);
  });

  test('names the states it explains', () => {
    said(CHECK_STATE_LABELS.skipped);
    said(CI_LABELS.cancelled);
    said(CI_LABELS.failure);
  });

  test('names the buttons on a failed check', () => {
    said('Copy output');
    said('Open full log');
    expect(source('web/src/lib/dialogs/CopyCheckLog.svelte')).toContain(
      'Copy output',
    );
    expect(source('web/src/lib/dialogs/CheckRunOutput.svelte')).toContain(
      'Open full log',
    );
  });

  test('names each run button the way the panel words it, best first', () => {
    const order: [RunLinkKind, string][] = [
      ['failed-run', 'Open latest failed run on'],
      ['running-run', 'Open latest running run on'],
      ['waiting-run', 'Open latest waiting run on'],
      ['latest-run', 'Open latest run on'],
    ];
    let at = -1;
    for (const [kind, words] of order) {
      expect(runLinkText(kind, 'X').startsWith(words)).toBe(true);
      const found = flat.indexOf(`**${words}**`);
      expect(found).toBeGreaterThan(at);
      at = found;
    }
    expect(runLinkText('run', 'X')).toBe('Open run on X');
    said('Open run on');
    said(runLinkText('failed-check', 'X'));
  });

  test('states the 256 KB and 30 second limits the code uses', () => {
    expect(flat).toContain('256 KB');
    expect(flat).toContain('30 seconds');
  });
});
