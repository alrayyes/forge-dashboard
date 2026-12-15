/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { auditSubject } from './audit-event-label';
import type { components } from './data/api-schema';

type Subject = components['schemas']['ForgeCallSubject'];

// Every value the API can send, spelled out as keys so that a value added to
// the contract fails the type check here until it is listed.
const every: Record<Subject, true> = {
  merge: true,
  close: true,
  reopen: true,
  update_branch: true,
  auto_merge: true,
  cancel_auto_merge: true,
  dependabot: true,
  renovate_rebase: true,
  cancel_renovate_rebase: true,
  rerun_checks: true,
  cancel_run: true,
  rerun_branch_checks: true,
  retarget: true,
  image: true,
  refresh: true,
  token_refresh: true,
};
const subjects = Object.keys(every);

describe('auditSubject', () => {
  test.each(subjects)('%s has a label in words, not its code', (s) => {
    const { label } = auditSubject(s);
    expect(label).not.toBe(s);
    expect(label).not.toContain('_');
  });

  test.each(subjects)('%s has a group and an icon', (s) => {
    const a = auditSubject(s);
    expect(a.group).not.toBe('');
    expect(a.icon).not.toBe('tag');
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
