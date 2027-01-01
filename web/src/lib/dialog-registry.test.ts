// The walk in dialog-contract.component.ts mounts the dialogs it can. This one
// reads the source, so a dialog nobody mounted still has to follow the same
// chrome (#8315): every <dialog> in the app has a heading and a close control,
// and a panel's X is the shared .dialog-close, not a hand-rolled button.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { Glob } from 'bun';

const root = new URL('..', import.meta.url).pathname;
const files = [...new Glob('**/*.svelte').scanSync(root)]
  .filter((f) => !/\.(stories|test)\./.test(f))
  .filter((f) => readFileSync(root + f, 'utf8').includes('<dialog'));

// A confirm closes through its Cancel button, by design: no X, no backdrop.
const confirms = new Set([
  'lib/features/actions/MergeSameDialog.svelte',
  'lib/features/bulk-actions/ConfirmDialog.svelte',
  'lib/features/bulk-actions/UpdateAllDialog.svelte',
]);

// A dialog that hands its header or body to another component is read with it.
const parts: Record<string, string[]> = {
  'lib/dialogs/PullRequestDetailsDialog.svelte': [
    'lib/features/details/DetailsHeader.svelte',
  ],
  'lib/features/bulk-actions/ConfirmDialog.svelte': [
    'lib/features/bulk-actions/RebaseAllDialog.svelte',
    'lib/features/bulk-actions/RerunAllDialog.svelte',
  ],
};

// The dialogs the app ships, by file. A count floor let one go missing
// unnoticed, so the list is exact: a dialog added or removed is a line here.
// The audit log left it when #8395 moved it onto the shared FilterSheet (#8398).
const shipped = [
  'lib/features/main-branches/AdvisoriesDialog.svelte',
  'lib/features/audit-log/AuditEventDialog.svelte',
  'lib/shell/BottomNav.svelte',
  'lib/dialogs/CheckRunOutput.svelte',
  'lib/LiveDetails.svelte',
  'lib/features/milestones/MilestoneDialog.svelte',
  'lib/dialogs/PipelineDialog.svelte',
  'lib/dialogs/PullRequestDetailsDialog.svelte',
  'lib/deployments/DeploymentHistoryDialog.svelte',
  'lib/features/actions/MergeSameDialog.svelte',
  'lib/features/bulk-actions/ConfirmDialog.svelte',
  'lib/features/bulk-actions/UpdateAllDialog.svelte',
  'lib/features/details/ImageViewer.svelte',
  'lib/ui/FilterSheet.svelte',
  'lib/scheduled-runs/RunScheduledDialog.svelte',
];

test('the walk finds the dialogs this app ships', () => {
  expect([...files].sort()).toEqual([...shipped].sort());
});

for (const file of files) {
  test(`${file} has a heading and the shared close control`, () => {
    const own = readFileSync(root + file, 'utf8');
    // The shared header carries the h2 and the X for a dialog that uses it.
    const header = own.includes('<DialogHeader')
      ? ['lib/ui/DialogHeader.svelte']
      : [];
    const src = [file, ...(parts[file] ?? []), ...header]
      .map((f) => readFileSync(root + f, 'utf8'))
      .join('\n');
    const markup = src
      .replace(/<(style|script)[\s\S]*?<\/\1>/g, '')
      .replace(/<!--[\s\S]*?-->/g, '');
    expect(markup, 'no h2 heading').toMatch(/<h2[\s>]/);
    if (confirms.has(file)) {
      expect(markup, 'a confirm needs Cancel').toMatch(/Cancel/);
      expect(markup, 'a confirm has no X').not.toContain('dialog-close');
      return;
    }
    const dialogs = markup.match(/<dialog[\s>]/g)?.length ?? 0;
    const closes =
      markup.match(/class="[^"]*\bdialog-close\b[^"]*"/g)?.length ?? 0;
    expect(
      closes,
      'one shared close X for each <dialog>',
    ).toBeGreaterThanOrEqual(dialogs);
    expect(markup, 'close X drawn as a glyph').not.toContain('&times;');
  });
}
