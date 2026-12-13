import { expect, test } from 'bun:test';
import type { PullRequestItem } from '#lib/data/wire.js';
import { createStatusFix } from './status-fix.js';

const BUTTON = {} as HTMLElement;

// The server's action names; a Dependabot lists a recreate beside its rebase.
function item(action: string, ...others: string[]): PullRequestItem {
  return {
    forge: 'github',
    allowedActions: [action, ...others].map((a) => ({ action: a })),
    status: { code: 'conflict', action },
  } as unknown as PullRequestItem;
}

const dependabot = () => item('bot_rebase', 'bot_recreate');

function fix({ settled = false, scope = '', offered = true } = {}) {
  return createStatusFix({
    scope: () => scope,
    isSettled: () => settled,
    dependabotOffer: () => (offered ? {} : null),
    dependabotButton: () => BUTTON,
    updateBranchCell: () => BUTTON,
    renovateRebaseCell: () => BUTTON,
  });
}

test('names the action and draws its button', () => {
  const pr = item('bot_rebase');
  expect(fix().name(pr)).toBe('renovate_rebase');
  expect(fix().cell(pr)).toBe(BUTTON);
});

test('leaves Update branch to the action column', () => {
  expect(fix().name(item('update_branch'))).toBeNull();
  expect(fix().cell(item('update_branch'))).toBe(BUTTON);
});

test('a settled pull request has nothing to fix', () => {
  const made = fix({ settled: true });
  expect(made.name(item('bot_rebase'))).toBeNull();
  expect(made.cell(item('bot_rebase'))).toBeNull();
});

test('asks the offer on a row, and builds a button in the pop-up', () => {
  const pr = dependabot();
  expect(fix({ offered: false }).name(pr)).toBeNull();
  expect(fix({ offered: false, scope: 'dlg-' }).name(pr)).toBe(
    'dependabot_rebase',
  );
});

test('the Dependabot rebase button only where it is listed', () => {
  expect(fix().dependabotCell(dependabot())).toBe(BUTTON);
  expect(fix().dependabotCell(item('update_branch'))).toBeNull();
});
