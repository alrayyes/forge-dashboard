/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { subjectsInGroup } from './audit-event-label';
import {
  auditCounts,
  readAuditFacets,
  targetChoices,
} from './audit-log-facets';

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));
const f = (pairs: [string, number][] = []) =>
  pairs.map(([value, count]) => ({ value, count }));
const body = (over: Record<string, [string, number][]> = {}) => ({
  severity: f(over.severity),
  subject: f(over.subject),
  initiator: f(over.initiator),
  repo: f(over.repo),
  window: f(over.window),
});
const q = new URLSearchParams({ type: 'forge_call', minSeverity: 'warn' });

describe('readAuditFacets', () => {
  test('asks the facets endpoint with the same query', async () => {
    let asked = '';
    await readAuditFacets(q, (url) => {
      asked = url;
      return json(body());
    });
    expect(asked).toBe(
      '/api/v1/server-events/facets?type=forge_call&minSeverity=warn',
    );
  });

  test('an answer comes back ready', async () => {
    const r = await readAuditFacets(q, () => json(body()));
    expect(r).toEqual({ kind: 'ready', facets: body() });
  });

  test('a 401 says signed out', async () => {
    expect((await readAuditFacets(q, () => json({}, 401))).kind).toBe(
      'signed-out',
    );
  });

  test('a refusal carries the server message', async () => {
    const r = await readAuditFacets(q, () => json({ error: 'bad' }, 400));
    expect(r).toEqual({ kind: 'error', message: 'bad' });
  });

  test('an answer without the five lists is an error', async () => {
    const r = await readAuditFacets(q, () => json({ events: [] }));
    expect(r.kind).toBe('error');
  });

  test('a network error is an error, not a throw', async () => {
    const r = await readAuditFacets(q, () =>
      Promise.reject(new Error('offline')),
    );
    expect(r).toEqual({ kind: 'error', message: 'offline' });
  });
});

describe('auditCounts', () => {
  test('outcome sums the exact levels: warnings are warn and error', () => {
    const c = auditCounts(
      body({
        severity: [
          ['info', 30],
          ['warn', 4],
          ['error', 1],
        ],
      }),
    );
    expect(c.outcome).toEqual({ any: 35, warnings: 5, errors: 1 });
  });

  test('a group sums its subjects, and Any every subject', () => {
    const [a, b] = subjectsInGroup('Merging');
    const c = auditCounts(
      body({
        subject: [
          [a ?? '', 3],
          [b ?? 'x', 2],
          ['mystery', 4],
        ],
      }),
    );
    expect(c.group.Merging).toBe(a === b ? 3 : 5);
    expect(c.group['Close and reopen']).toBe(0);
    expect(c.anyGroup).toBe(9 - (a === b ? 2 : 0));
  });

  test('By: you is user, automation the four, server none', () => {
    const c = auditCounts(
      body({
        initiator: [
          ['user', 5],
          ['auto_merge', 2],
          ['merge_stack', 1],
          ['queued_action', 1],
          ['none', 3],
        ],
      }),
    );
    expect(c.by).toEqual({ anyone: 12, you: 5, automation: 4, server: 3 });
  });

  test('When reads the three windows and nothing for custom', () => {
    const c = auditCounts(
      body({
        window: [
          ['1h', 1],
          ['24h', 4],
          ['7d', 9],
        ],
      }),
    );
    expect(c.when).toEqual({ '1h': 1, '24h': 4, '7d': 9 });
  });

  test('a missing value counts as 0', () => {
    const c = auditCounts(body());
    expect(c.outcome.any).toBe(0);
    expect(c.when['1h']).toBe(0);
  });

  test('repos keep their counts', () => {
    const c = auditCounts(
      body({
        repo: [
          ['a/b', 2],
          ['a/c', 0],
        ],
      }),
    );
    expect(c.repo).toEqual({ 'a/b': 2, 'a/c': 0 });
  });
});

describe('targetChoices', () => {
  const counts = { 'a/b': 2, 'a/c': 0, 'a/new': 3 };

  test('lists repositories with events, leaves the others out and counts them', () => {
    const r = targetChoices(['a/b', 'a/c', 'a/d'], counts, '');
    expect(r.names).toEqual(['a/b', 'a/new']);
    expect(r.leftOut).toEqual(['a/c', 'a/d']);
  });

  test('a repository only the facets know is listed', () => {
    expect(targetChoices([], counts, '').names).toEqual(['a/b', 'a/new']);
  });

  test('the chosen one stays listed even with nothing', () => {
    const r = targetChoices(['a/b', 'a/c'], counts, 'a/c');
    expect(r.names).toEqual(['a/b', 'a/c', 'a/new']);
    expect(r.leftOut).toEqual([]);
  });

  test('names match whatever their case', () => {
    const r = targetChoices(['A/B'], { 'a/b': 1 }, '');
    expect(r.names).toEqual(['A/B']);
    expect(r.counts).toEqual({ 'A/B': 1 });
  });

  test('names come sorted whatever their case', () => {
    const r = targetChoices(['b/x'], { 'A/y': 1, 'b/x': 1 }, '');
    expect(r.names).toEqual(['A/y', 'b/x']);
  });
});

describe('targetChoices, a chosen name nothing else lists', () => {
  test('stays listed', () => {
    expect(targetChoices([], {}, 'z/gone').names).toEqual(['z/gone']);
  });
});
