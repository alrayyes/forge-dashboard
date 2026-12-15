import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { PullRequestItem } from '#lib/data/wire.js';
import { createPullChecks } from './pull-checks.js';

const item = {
  forge: 'github',
  repo: 'demo-owner/demo-repo',
  number: 7,
} as unknown as PullRequestItem;

const key = 'pipeline-trigger-github-demo-owner-demo-repo-7';
const real = globalThis.document;
let focused: string[] = [];
let present: string[] = [];

beforeEach(() => {
  focused = [];
  present = [];
  globalThis.document = {
    getElementById: (id: string) =>
      present.includes(id) ? { focus: () => focused.push(id) } : null,
  } as never;
});
afterEach(() => {
  globalThis.document = real;
});

function closeAfterOpening() {
  let onClose = () => {};
  const checks = createPullChecks({
    dialog: () =>
      ({
        open: (opts: { onClose: () => void }) => (onClose = opts.onClose),
      }) as never,
    pulls: () => [item],
    paused: () => false,
    draw: () => {},
    folds: { setLive: () => false } as never,
    rerunState: {},
    rerunQueued: () => false,
    sendRerun: () => {},
    proactiveLock: () => null,
    hiddenByRateLimit: () => false,
    lockedButton: () => ({}) as never,
  });
  checks.open(item);
  onClose();
}

describe('closing the checks dialog', () => {
  test('puts focus back on the pill in the pull request dialog it came from', () => {
    present = [key, `dlg-${key}`];
    closeAfterOpening();
    expect(focused).toEqual([`dlg-${key}`]);
  });

  test("puts focus back on the row's pill when no dialog is open", () => {
    present = [key];
    closeAfterOpening();
    expect(focused).toEqual([key]);
  });
});
