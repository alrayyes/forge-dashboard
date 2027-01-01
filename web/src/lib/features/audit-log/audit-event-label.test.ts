/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { components } from '../../data/api-schema';
import { auditSubject, otherSubjectLabel } from './audit-event-label';

type Subject = components['schemas']['ForgeCallSubject'];

// Every value the API can send, spelled out as keys so that a value added to
// the contract fails the type check here until it is listed.
const every: Record<Subject, true> = {
  merge: true,
  close: true,
  reopen: true,
  close_milestone: true,
  reopen_milestone: true,
  update_branch: true,
  auto_merge: true,
  cancel_auto_merge: true,
  dependabot: true,
  renovate_rebase: true,
  cancel_renovate_rebase: true,
  rerun_checks: true,
  cancel_run: true,
  approve_run: true,
  run_workflow: true,
  sync_push_mirrors: true,
  rerun_branch_checks: true,
  retarget: true,
  enqueue: true,
  image: true,
  refresh: true,
  token_refresh: true,
  list_checks: true,
};
const subjects = Object.keys(every);

describe('auditSubject', () => {
  test.each(subjects)('%s has a label that is not its code', (s) => {
    expect(auditSubject(s).label).not.toBe(s);
  });

  test.each(subjects)('%s has a label without an underscore', (s) => {
    expect(auditSubject(s).label).not.toContain('_');
  });

  test.each(subjects)('%s has a group', (s) => {
    expect(auditSubject(s).group).not.toBe('');
  });

  test.each(subjects)('%s has an icon of its own', (s) => {
    expect(auditSubject(s).icon).not.toBe('tag');
  });

  test.each([
    ['merge', 'Merging'],
    ['auto_merge', 'Merging'],
    ['enqueue', 'Merging'],
    ['close', 'Close and reopen'],
    ['reopen', 'Close and reopen'],
    ['update_branch', 'Branch updates'],
    ['rerun_checks', 'Checks and runs'],
    ['list_checks', 'Checks and runs'],
    ['dependabot', 'Bot commands'],
    ['refresh', 'Refresh and images'],
    ['token_refresh', 'Refresh and images'],
  ])('%s sits in the group %s', (s, group) => {
    expect(auditSubject(s).group).toBe(group);
  });

  test.each(subjects)('%s is known', (s) => {
    expect(auditSubject(s).known).toBe(true);
  });

  test('merging shares the auto-merge icon across its three subjects', () => {
    const icons = ['merge', 'auto_merge', 'cancel_auto_merge'].map(
      (s) => auditSubject(s).icon,
    );
    expect(new Set(icons)).toEqual(new Set(['merge']));
  });

  test('close and reopen share the pull request icon', () => {
    expect([auditSubject('close').icon, auditSubject('reopen').icon]).toEqual([
      'pull-request',
      'pull-request',
    ]);
  });

  test('branch updates use the behind icon', () => {
    expect([
      auditSubject('update_branch').icon,
      auditSubject('retarget').icon,
    ]).toEqual(['behind', 'behind']);
  });

  test('checks and runs use the play icon', () => {
    const icons = ['rerun_checks', 'cancel_run', 'rerun_branch_checks'].map(
      (s) => auditSubject(s).icon,
    );
    expect(new Set(icons)).toEqual(new Set(['play']));
  });

  test('bot commands use the bot icon', () => {
    const icons = [
      'dependabot',
      'renovate_rebase',
      'cancel_renovate_rebase',
    ].map((s) => auditSubject(s).icon);
    expect(new Set(icons)).toEqual(new Set(['bot']));
  });

  test('refresh and images use the server icon', () => {
    const icons = ['refresh', 'image', 'token_refresh'].map(
      (s) => auditSubject(s).icon,
    );
    expect(new Set(icons)).toEqual(new Set(['server']));
  });

  test('a subject the app does not know shows its raw value with a tag icon', () => {
    expect(auditSubject('brand_new')).toMatchObject({
      label: 'brand_new',
      icon: 'tag',
      known: false,
    });
  });

  test('a subject the app does not know is never blank', () => {
    expect(auditSubject('').label).not.toBe('');
  });
});

// An Event pill holds one short label that never wraps (#7074), so no known
// label may run past three words.
test('every known label is at most three words', () => {
  for (const subject of Object.keys(every)) {
    const { label } = auditSubject(subject);
    expect(label.split(/\s+/).length).toBeLessThanOrEqual(3);
  }
});

test('refresh reads Forge refreshed', () => {
  expect(auditSubject('refresh').label).toBe('Forge refreshed');
});

describe('otherSubjectLabel', () => {
  test('switching a whole page is said in words', () => {
    expect(otherSubjectLabel('page_auto_update')).toBe(
      'Keep a page up to date',
    );
  });

  test('any other subject stays as stored', () => {
    expect(otherSubjectLabel('/api/v1/dashboard')).toBeUndefined();
    expect(otherSubjectLabel('constructor')).toBeUndefined();
  });
});
