import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultSpecFile, loadSpec } from '../tests/mock-spec/spec-file';
import { SpecValidator } from '../tests/mock-spec/spec-validator';
import { rowState } from '../web/src/lib/data/row-state';
import {
  CONFLICT_UNCONFIRMED,
  dashboardWith,
  PICTURES,
  SECTION_PICTURES,
  sectionDashboard,
} from './help-pictures-facts';

const validator = new SpecValidator(loadSpec(defaultSpecFile()));
const docs = join(import.meta.dir, '..', 'docs');
const ALL = [...PICTURES, ...SECTION_PICTURES];

describe('the facts behind each Help picture', () => {
  test.each(PICTURES.map((p) => [p.name, p] as const))(
    '%s matches the API schema, as the server sends it',
    (_name, picture) => {
      const verdict = validator.validate({
        method: 'GET',
        path: '/api/v1/dashboard',
        status: 200,
        body: dashboardWith(picture.pullRequest),
        hasBody: true,
      });
      expect(verdict).toEqual({ kind: 'ok' });
    },
  );

  test("a section's facts match the API schema, as the server sends it", () => {
    const verdict = validator.validate({
      method: 'GET',
      path: '/api/v1/dashboard',
      status: 200,
      body: sectionDashboard(),
      hasBody: true,
    });
    expect(verdict).toEqual({ kind: 'ok' });
  });

  test.each(PICTURES.map((p) => [p.name, p] as const))(
    '%s draws the chip the picture is of',
    (_name, picture) => {
      const facts = picture.pullRequest as unknown as Parameters<
        typeof rowState
      >[0];
      expect(rowState(facts).chipLabel).toBe(picture.chip);
    },
  );

  test('the unconfirmed conflict is one the row marks as unconfirmed', () => {
    const facts = CONFLICT_UNCONFIRMED as unknown as Parameters<
      typeof rowState
    >[0];
    expect(rowState(facts).conflict).toBe('unconfirmed');
  });

  test('the unconfirmed conflict carries the box the row draws', () => {
    expect(CONFLICT_UNCONFIRMED.conflictNotice).toMatchObject({
      level: 'warning',
      title: 'Conflict not confirmed',
    });
  });

  test('every picture file belongs to a picture in the list', () => {
    const names = new Set(ALL.flatMap((p) => [p.name, `${p.name}-dark`]));
    for (const file of readdirSync(join(docs, 'pictures'))) {
      expect(names.has(file.replace(/\.webp$/, ''))).toBe(true);
    }
  });

  test('every picture in the list is shown by a doc', () => {
    const text = readdirSync(docs)
      .filter((f) => f.endsWith('.md'))
      .map((f) => readFileSync(join(docs, f), 'utf8'))
      .join('\n');
    for (const p of ALL) {
      expect(text).toContain(`](pictures/${p.name}.webp)`);
    }
  });
});

describe('the Behind main picture', () => {
  const behind = PICTURES.find((p) => p.name === 'behind-main');

  test('offers what the server offers a GitHub pull request that is behind', () => {
    expect(behind?.pullRequest).toMatchObject({
      allowedActions: [
        { action: 'merge', blocked: { code: 'behind', reason: 'behind' } },
        { action: 'close' },
        { action: 'update_branch', primary: true },
        { action: 'auto_merge' },
      ],
      status: { code: 'behind', reason: 'behind', action: 'update_branch' },
      outOfDate: true,
      navBehind: true,
      readyToMerge: false,
    });
  });
});
