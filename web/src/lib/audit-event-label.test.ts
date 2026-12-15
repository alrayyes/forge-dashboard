/// <reference types="bun" />
import { expect, test } from 'bun:test';
import {
  auditGroups,
  auditSubject,
  subjectsInGroup,
} from './audit-event-label';

// An Event pill holds one short label that never wraps or gets cut (#7074), so
// no label may run past three words.
test('every known label is at most three words', () => {
  const subjects = auditGroups.flatMap(subjectsInGroup);
  expect(subjects.length).toBeGreaterThan(10);
  for (const subject of subjects) {
    const { label, known } = auditSubject(subject);
    expect(known).toBe(true);
    expect(label.split(/\s+/).length).toBeLessThanOrEqual(3);
  }
});

test('refresh reads Forge refreshed', () => {
  expect(auditSubject('refresh').label).toBe('Forge refreshed');
});
