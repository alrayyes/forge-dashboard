/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { auditQuery, rangeInstant } from './audit-log-query';
import {
  auditAddress,
  byOf,
  dayHeading,
  defaultState,
  footerRange,
  isDefault,
  outcomeView,
  parseAuditAddress,
  utcOffset,
} from './audit-log-view';

describe('the address', () => {
  test('the default state has an empty address', () => {
    expect(auditAddress(defaultState())).toBe('');
  });

  test('each tab keeps its own filters in the address and reads them back', () => {
    const state = defaultState();
    state.tab = 'requests';
    state.actions.groups = ['Merging', 'Bot commands'];
    state.actions.when = '7d';
    state.requests.outcome = 'errors';
    const address = auditAddress(state);
    expect(address).toContain('tab=requests');
    expect(parseAuditAddress(address)).toEqual(state);
  });

  test('By is kept in the address for forge actions and read back', () => {
    const state = defaultState();
    state.actions.by = 'automation';
    expect(auditAddress(state)).toBe('?by=automation');
    expect(parseAuditAddress('?by=automation')).toEqual(state);
    for (const by of ['you', 'server'] as const) {
      state.actions.by = by;
      expect(parseAuditAddress(auditAddress(state))).toEqual(state);
    }
  });

  test('By is not read for the API requests tab, nor an unknown value', () => {
    expect(parseAuditAddress('?r_by=you&tab=requests').requests.by).toBe(
      'anyone',
    );
    expect(parseAuditAddress('?by=everyone').actions.by).toBe('anyone');
  });

  test('the repository is kept in the address, r_repo on API requests', () => {
    const state = defaultState();
    state.actions.repo = 'acme/docs';
    state.requests.repo = 'acme/api';
    expect(auditAddress(state)).toBe('?repo=acme%2Fdocs&r_repo=acme%2Fapi');
    expect(parseAuditAddress(auditAddress(state))).toEqual(state);
  });

  test('a repository that is not a whole owner/repo is not read', () => {
    for (const bad of ['acme', 'acme/', '/docs', 'a b/c', 'a/b/c']) {
      const q = `?repo=${encodeURIComponent(bad)}&r_repo=${encodeURIComponent(bad)}`;
      const s = parseAuditAddress(q);
      expect(s.actions.repo).toBe('');
      expect(s.requests.repo).toBe('');
    }
  });

  test('a custom range is kept per tab', () => {
    const state = defaultState();
    state.requests.when = 'custom';
    state.requests.from = '2026-12-01T08:00';
    state.requests.to = '2026-12-02T09:30';
    expect(parseAuditAddress(auditAddress(state))).toEqual(state);
  });

  test('values this page does not know fall back to the defaults', () => {
    const read = parseAuditAddress(
      '?tab=everything&outcome=bad&when=year&action=Nope',
    );
    expect(read).toEqual(defaultState());
  });

  test('errors only is not read for forge actions', () => {
    expect(parseAuditAddress('?outcome=errors').actions.outcome).toBe(
      'warnings',
    );
  });
});

describe('isDefault', () => {
  test('is true for fresh filters and false once any one moves', () => {
    const f = defaultState().actions;
    expect(isDefault(f)).toBe(true);
    expect(isDefault({ ...f, groups: ['Merging'] })).toBe(false);
    expect(isDefault({ ...f, outcome: 'warnings' })).toBe(false);
    expect(isDefault({ ...f, when: '1h' })).toBe(false);
    expect(isDefault({ ...f, by: 'you' })).toBe(false);
    expect(isDefault({ ...f, repo: 'acme/docs' })).toBe(false);
  });
});

describe('outcomeView', () => {
  test('a forge write that went through is Done, in the good tone', () => {
    expect(outcomeView({ type: 'forge_call', severity: 'info' })).toEqual({
      label: 'Done',
      tone: 'good',
      shape: 'check',
    });
  });
  test('a failed write is Failed, in the bad tone with its own shape', () => {
    expect(outcomeView({ type: 'forge_call', severity: 'warn' })).toEqual({
      label: 'Failed',
      tone: 'bad',
      shape: 'cross',
    });
  });
  test('rate limited and refused are warnings with a triangle', () => {
    expect(
      outcomeView({
        type: 'forge_call',
        severity: 'warn',
        code: 'rate_limited',
      }),
    ).toEqual({ label: 'Rate limited', tone: 'warn', shape: 'triangle' });
    expect(
      outcomeView({ type: 'forge_call', severity: 'warn', code: 'refused' }),
    ).toEqual({ label: 'Refused', tone: 'warn', shape: 'triangle' });
  });
  test('a request names its status and takes its tone from severity', () => {
    expect(
      outcomeView({ type: 'request', severity: 'warn', status: 409 }),
    ).toEqual({ label: '409 Conflict', tone: 'warn', shape: 'triangle' });
    expect(
      outcomeView({ type: 'request', severity: 'error', status: 500 }),
    ).toEqual({ label: '500 Server error', tone: 'bad', shape: 'cross' });
    expect(
      outcomeView({ type: 'request', severity: 'info', status: 200 }),
    ).toEqual({ label: '200 OK', tone: 'good', shape: 'check' });
  });
});

describe('outcomeView with a severity this build does not know', () => {
  test.each(['forge_call', 'request'])(
    'a %s shows the raw value, neutral, with a tag shape',
    (type) => {
      const severity = 'fatal' as unknown as 'info';
      expect(outcomeView({ type, severity })).toEqual({
        label: 'fatal',
        tone: 'neutral',
        shape: 'tag',
      });
    },
  );
  test('an empty severity is still never blank', () => {
    const severity = '' as unknown as 'info';
    expect(outcomeView({ type: 'request', severity })).toEqual({
      label: 'Unknown',
      tone: 'neutral',
      shape: 'tag',
    });
  });
});

describe('byOf', () => {
  test('the owner asking is You', () => {
    expect(byOf({ type: 'forge_call', attrs: { initiator: 'user' } })).toEqual({
      text: 'You',
      kind: 'user',
    });
  });
  test.each([
    'auto_merge',
    'auto_update_branch',
    'queued_action',
    'merge_stack',
  ])('%s is Automation', (initiator) => {
    expect(byOf({ type: 'forge_call', attrs: { initiator } })).toEqual({
      text: 'Automation',
      kind: 'automation',
    });
  });
  test('an initiator the page does not know is still Automation', () => {
    expect(
      byOf({ type: 'forge_call', attrs: { initiator: 'nightly_sweep' } }).text,
    ).toBe('Automation');
  });
  test('a forge call with no initiator was the server', () => {
    expect(byOf({ type: 'forge_call' })).toEqual({
      text: 'Server',
      kind: 'server',
    });
  });
  test('a request shows its actor, or anonymous', () => {
    expect(byOf({ type: 'request', actor: 'ryan' }).text).toBe('ryan');
    expect(byOf({ type: 'request' }).text).toBe('anonymous');
  });
});

describe('utcOffset', () => {
  const winter = new Date('2026-12-12T12:00:00Z');
  test('names the zone offset at that instant', () => {
    expect(utcOffset('Europe/Amsterdam', winter)).toBe('UTC+01:00');
    expect(
      utcOffset('Europe/Amsterdam', new Date('2026-07-12T12:00:00Z')),
    ).toBe('UTC+02:00');
    expect(utcOffset('Asia/Kolkata', winter)).toBe('UTC+05:30');
    expect(utcOffset('America/St_Johns', winter)).toBe('UTC-03:30');
  });
  test('UTC is +00:00', () => {
    expect(utcOffset('UTC', winter)).toBe('UTC+00:00');
  });
});

describe('dayHeading', () => {
  const now = new Date('2026-12-12T10:20:00Z');
  test('today and yesterday are words, then the weekday and date', () => {
    expect(dayHeading('2026-12-12', now, 'Europe/Amsterdam')).toEqual({
      lead: 'Today',
      date: 'Sat 12 Dec',
    });
    expect(dayHeading('2026-12-11', now, 'Europe/Amsterdam')).toEqual({
      lead: 'Yesterday',
      date: 'Fri 11 Dec',
    });
    expect(dayHeading('2026-12-08', now, 'Europe/Amsterdam')).toEqual({
      lead: '',
      date: 'Tue 8 Dec',
    });
  });
  test('today follows the zone: just after midnight there is already tomorrow', () => {
    const late = new Date('2026-12-12T23:30:00Z');
    expect(dayHeading('2026-12-13', late, 'Europe/Amsterdam').lead).toBe(
      'Today',
    );
    expect(dayHeading('2026-12-13', late, 'UTC').lead).toBe('');
  });
  test('the day after a daylight saving change is still yesterday', () => {
    const after = new Date('2026-03-29T10:00:00Z');
    expect(dayHeading('2026-03-28', after, 'Europe/Amsterdam').lead).toBe(
      'Yesterday',
    );
  });
});

describe('footerRange', () => {
  const now = new Date('2026-12-12T10:20:00Z');
  const at = (iso: string) => ({ at: iso });
  test('says newest back to oldest with their days', () => {
    expect(
      footerRange(
        [at('2026-12-12T09:14:00Z'), at('2026-12-11T17:47:00Z')],
        now,
        'Europe/Amsterdam',
      ),
    ).toBe('Showing 10:14 today back to 18:47 yesterday');
  });
  test('one day says the day once', () => {
    expect(
      footerRange(
        [at('2026-12-12T09:14:00Z'), at('2026-12-12T08:41:00Z')],
        now,
        'Europe/Amsterdam',
      ),
    ).toBe('Showing 10:14 back to 09:41 today');
  });
  test('nothing shown says nothing', () => {
    expect(footerRange([], now, 'UTC')).toBe('');
  });
});

describe('a custom range in the address', () => {
  test('filters the rows after a reload, a direct link or Back', () => {
    const state = parseAuditAddress(
      '?when=custom&from=2026-12-01T08:00&to=2026-12-02T09:30',
    );
    const q = auditQuery(state.actions, new Date('2026-12-15T12:00:00Z'));
    expect([q.get('since'), q.get('until')]).toEqual([
      rangeInstant('2026-12-01T08:00'),
      rangeInstant('2026-12-02T09:30'),
    ]);
  });
});
