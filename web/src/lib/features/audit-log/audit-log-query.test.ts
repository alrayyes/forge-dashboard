/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { subjectsInGroup } from './audit-event-label';
import {
  type AuditFilters,
  auditQuery,
  dayGroups,
  rangeInstant,
} from './audit-log-query';
import { dayHeading } from './audit-log-view';

const now = new Date('2026-12-15T12:00:00.000Z');
const base: AuditFilters = {
  show: 'actions',
  groups: [],
  outcome: 'any',
  by: 'anyone',
  repo: '',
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

  test('By maps to the server initiator values', () => {
    const initiators = (by: AuditFilters['by']) =>
      auditQuery({ ...base, by }, now).getAll('initiator');
    expect(initiators('anyone')).toEqual([]);
    expect(initiators('you')).toEqual(['user']);
    expect(initiators('automation')).toEqual([
      'auto_merge',
      'auto_update_branch',
      'queued_action',
      'merge_stack',
    ]);
    expect(initiators('server')).toEqual(['none']);
  });

  test('API requests never send an initiator', () => {
    expect(
      auditQuery({ ...base, show: 'requests', by: 'you' }, now).has(
        'initiator',
      ),
    ).toBe(false);
  });

  test('a chosen repository is sent as repo on both tabs', () => {
    for (const show of ['actions', 'requests'] as const) {
      expect(
        auditQuery({ ...base, show, repo: 'acme/docs' }, now).get('repo'),
      ).toBe('acme/docs');
    }
  });

  test('no repository chosen sends no repo', () => {
    expect(auditQuery(base, now).has('repo')).toBe(false);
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
        from: '2026-12-01T08:00',
        to: '2026-12-02T09:30',
      },
      now,
    );
    expect([q.get('since'), q.get('until')]).toEqual([
      rangeInstant('2026-12-01T08:00'),
      rangeInstant('2026-12-02T09:30'),
    ]);
  });

  test('a typed time is read in the zone given, as UTC', () => {
    expect(rangeInstant('2026-12-01T08:00', 'Pacific/Auckland')).toBe(
      '2026-11-30T19:00:00.000Z',
    );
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

  // Amsterdam's clocks went back at 01:00 UTC on 2026-10-25, so that day has
  // 25 hours. Rows either side of the change and of local midnight must land
  // under the right day, with the right Today and Yesterday (#7473).
  test('rows either side of a clock change and local midnight get the right day', () => {
    const zone = 'Europe/Amsterdam';
    const today = new Date('2026-10-26T10:00:00Z');
    const groups = dayGroups(
      [
        at('2026-10-24T21:59:00Z', 1), // 23:59 CEST, 24 Oct
        at('2026-10-24T22:30:00Z', 5), // 00:30 CEST on the 25th (+1 says the 24th)
        at('2026-10-25T00:30:00Z', 2), // 02:30 CEST, before the change
        at('2026-10-25T01:30:00Z', 3), // 02:30 CET, after it
        at('2026-10-25T22:30:00Z', 6), // 23:30 CET on the 25th (+2 says the 26th)
        at('2026-10-25T23:30:00Z', 4), // 00:30 CET, 26 Oct
      ],
      zone,
    );
    expect(
      groups.map((g) => [
        g.day,
        dayHeading(g.day, today, zone).lead,
        g.events.map((e) => e.id),
      ]),
    ).toEqual([
      ['2026-10-26', 'Today', [4]],
      ['2026-10-25', 'Yesterday', [6, 3, 2, 5]],
      ['2026-10-24', '', [1]],
    ]);
  });
});
