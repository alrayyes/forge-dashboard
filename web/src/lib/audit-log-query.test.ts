/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { subjectsInGroup } from './audit-event-label';
import {
  type AuditFilters,
  auditQuery,
  dayGroups,
  outcomeOf,
} from './audit-log-query';

const now = new Date('2026-12-15T12:00:00.000Z');
const base: AuditFilters = {
  show: 'actions',
  groups: [],
  outcome: 'any',
  when: '24h',
};

describe('auditQuery', () => {
  test('action groups only narrow forge actions, not requests', () => {
    expect(
      auditQuery({ ...base, show: 'requests', groups: ['Merging'] }, now).has(
        'subject',
      ),
    ).toBe(false);
  });

  test('forge actions ask for forge calls only', () => {
    expect(auditQuery(base, now).get('type')).toBe('forge_call');
  });

  test('API requests ask for requests only', () => {
    expect(auditQuery({ ...base, show: 'requests' }, now).get('type')).toBe(
      'request',
    );
  });

  test('everything asks for no type at all', () => {
    expect(auditQuery({ ...base, show: 'everything' }, now).has('type')).toBe(
      false,
    );
  });

  test('two selected groups ask for their subjects as repeated subject parameters', () => {
    const q = auditQuery(
      { ...base, groups: ['Merging', 'Close and reopen'] },
      now,
    );
    expect(q.getAll('subject').toSorted((a, b) => a.localeCompare(b))).toEqual(
      [
        ...subjectsInGroup('Merging'),
        ...subjectsInGroup('Close and reopen'),
      ].toSorted((a, b) => a.localeCompare(b)),
    );
  });

  test('no group selected asks for no subject', () => {
    expect(auditQuery(base, now).has('subject')).toBe(false);
  });

  test('warnings and errors ask for warn or worse', () => {
    expect(
      auditQuery({ ...base, outcome: 'warnings' }, now).get('minSeverity'),
    ).toBe('warn');
  });

  test('errors only asks for error', () => {
    expect(
      auditQuery({ ...base, show: 'requests', outcome: 'errors' }, now).get(
        'minSeverity',
      ),
    ).toBe('error');
  });

  test('any outcome asks for no severity', () => {
    expect(auditQuery(base, now).has('minSeverity')).toBe(false);
  });

  test('the default window is the last 24 hours', () => {
    expect(auditQuery(base, now).get('since')).toBe('2026-12-14T12:00:00.000Z');
  });

  test('1 hour, 7 days', () => {
    const since = (when: AuditFilters['when']) =>
      auditQuery({ ...base, when }, now).get('since');
    expect([since('1h'), since('7d')]).toEqual([
      '2026-12-15T11:00:00.000Z',
      '2026-12-08T12:00:00.000Z',
    ]);
  });

  test('a custom window uses its own bounds', () => {
    const q = auditQuery(
      {
        ...base,
        when: 'custom',
        since: '2026-12-01T00:00:00.000Z',
        until: '2026-12-02T00:00:00.000Z',
      },
      now,
    );
    expect([q.get('since'), q.get('until')]).toEqual([
      '2026-12-01T00:00:00.000Z',
      '2026-12-02T00:00:00.000Z',
    ]);
  });

  test('an older page passes nextBefore as before', () => {
    expect(auditQuery(base, now, 'abc').get('before')).toBe('abc');
  });

  test('forge actions are never offered errors only', () => {
    expect(
      auditQuery({ ...base, outcome: 'errors' }, now).get('minSeverity'),
    ).toBe('warn');
  });
});

describe('outcomeOf', () => {
  test('a forge action that went through reads Done', () => {
    expect(outcomeOf({ type: 'forge_call', severity: 'info' })).toBe('Done');
  });

  test('a forge action that did not go through reads Failed', () => {
    expect(outcomeOf({ type: 'forge_call', severity: 'warn' })).toBe('Failed');
  });

  test('an API request shows its severity as a word', () => {
    expect(outcomeOf({ type: 'request', severity: 'error' })).toBe('Error');
  });
});

describe('dayGroups', () => {
  const at = (iso: string, id: number) => ({ id, at: iso });

  test('lists newest first and starts a heading per day', () => {
    const groups = dayGroups(
      [
        at('2026-12-14T09:00:00Z', 1),
        at('2026-12-15T08:00:00Z', 2),
        at('2026-12-15T10:00:00Z', 3),
      ],
      'UTC',
    );
    expect(groups.map((g) => [g.day, g.events.map((e) => e.id)])).toEqual([
      ['2026-12-15', [3, 2]],
      ['2026-12-14', [1]],
    ]);
  });

  test('days follow the given zone, not UTC', () => {
    const groups = dayGroups(
      [at('2026-12-14T23:30:00Z', 1)],
      'Europe/Amsterdam',
    );
    expect(groups[0]?.day).toBe('2026-12-15');
  });
});
