/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { USER_DOCS } from './docs-list';

// The page names the form's controls by the words the app draws, so a wording
// change fails here until the page says the same.
const SLUG = 'run-a-workflow-by-hand';
const root = join(import.meta.dir, '..', '..', '..', '..');
const source = (path: string) => readFileSync(join(root, path), 'utf8');
const flat = source(`docs/${SLUG}.md`).replace(/\s+/g, ' ');

describe('the Run a workflow by hand page', () => {
  test('is a Help page', () => {
    expect(USER_DOCS.map((d) => d.slug)).toContain(SLUG);
  });

  test('says how to run a workflow, in the words of the form', () => {
    const drawn =
      source('web/src/lib/dialogs/PipelineDialog.svelte') +
      source('web/src/lib/RunWorkflow.svelte');
    for (const words of ['Run a workflow', 'Branch or tag', 'Run workflow']) {
      expect(flat).toContain(`**${words}**`);
      expect(drawn).toContain(words);
    }
  });
});
