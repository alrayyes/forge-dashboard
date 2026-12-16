import { describe, expect, test } from 'bun:test';
import { eventSections, resultsJson } from './audit-event-dialog';

const fmt = { time: '2026-12-12 10:14:03 +01:00' };

const merge = {
  id: 7,
  at: '2026-12-12T09:14:03.000Z',
  type: 'forge_call' as const,
  severity: 'info' as const,
  subject: 'merge',
  attrs: {
    forge: 'github',
    repo: 'octo-demo/widgets',
    number: '42',
    initiator: 'user',
  },
};

const rows = (e: Parameters<typeof eventSections>[0], title: string) =>
  eventSections(e, fmt).find((s) => s.title === title)?.rows ?? [];

describe('eventSections', () => {
  test('a forge action has When, What, Target and Who', () => {
    expect(eventSections(merge, fmt).map((s) => s.title)).toEqual([
      'When',
      'What',
      'Target',
      'Who',
    ]);
    expect(rows(merge, 'Target').map((r) => r.label)).toEqual([
      'Forge',
      'Repository',
      'Number',
    ]);
    expect(rows(merge, 'Who')[0]).toMatchObject({
      label: 'Initiator',
      code: 'user',
    });
  });

  test('the time is to the second and a request adds its duration', () => {
    const req = {
      id: 8,
      at: '2026-12-12T09:12:40.000Z',
      type: 'request' as const,
      severity: 'warn' as const,
      subject: '/api/v1/pull-requests/merge',
      method: 'POST',
      status: 409,
      durationMs: 312,
      actor: 'demo-owner',
    };
    expect(rows(req, 'When').map((r) => r.label)).toEqual(['Time', 'Duration']);
    expect(rows(req, 'When')[0].value).toBe(fmt.time);
    expect(rows(req, 'When')[1].value).toBe('312 ms');
    expect(rows(req, 'What').map((r) => r.label)).toEqual([
      'Type',
      'Method',
      'Route',
      'Status',
      'Result',
      'Severity',
    ]);
    expect(rows(req, 'Who')[0]).toMatchObject({
      label: 'Actor',
      value: 'demo-owner',
    });
    expect(eventSections(req, fmt).map((s) => s.title)).not.toContain('Target');
  });

  test('an attribute it does not know is listed by name', () => {
    const e = { ...merge, attrs: { ...merge.attrs, colour: 'teal' } };
    expect(rows(e, 'Target')).toContainEqual({
      label: 'colour',
      value: 'teal',
      code: undefined,
    });
  });
});

describe('severity', () => {
  const severity = (value: string) =>
    rows({ ...merge, severity: value as never }, 'What').find(
      (r) => r.label === 'Severity',
    );

  test('an unknown value is shown raw, never blank', () => {
    expect(severity('fatal')).toMatchObject({ value: 'fatal', code: 'fatal' });
  });

  test('an empty value reads Unknown', () => {
    expect(severity('')?.value).toBe('Unknown');
  });
});

describe('resultsJson', () => {
  const q = new URLSearchParams(
    'type=forge_call&since=2026-12-11T00:00:00.000Z&subject=merge',
  );
  test('keeps the query keys it knows, drops unset ones, dedupes by id', () => {
    const out = JSON.parse(
      resultsJson(q, { cut: true, earliest: '2026-12-11T01:00:00.000Z' }, [
        merge,
        merge,
        { ...merge, id: 9 },
      ]),
    );
    expect(Object.keys(out)).toEqual(['query', 'cut', 'earliest', 'events']);
    expect(out.query).toEqual({
      type: 'forge_call',
      since: '2026-12-11T00:00:00.000Z',
    });
    expect(out.cut).toBe(true);
    expect(out.events.map((e: { id: number }) => e.id)).toEqual([7, 9]);
  });
});
