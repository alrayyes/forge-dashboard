import { describe, expect, test } from 'bun:test';
import {
  checksTargetOf,
  eventSections,
  resultsJson,
} from './audit-event-dialog';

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
  test('switching a whole page reads as words, with the stored subject', () => {
    const e = {
      ...merge,
      type: 'automation' as const,
      subject: 'page_auto_update',
      code: 'enabled',
      attrs: {},
    };

    expect(rows(e, 'What')).toContainEqual({
      label: 'Subject',
      value: 'Keep a page up to date',
      code: 'page_auto_update',
    });
  });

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

describe('the Response card (#8220)', () => {
  const refused = {
    id: 8,
    at: '2026-12-12T09:12:40.000Z',
    type: 'request' as const,
    severity: 'warn' as const,
    subject: 'POST /api/v1/pull-requests/rerun-checks',
    method: 'POST',
    status: 409,
    code: 'client_error',
    actor: 'demo-owner',
    attrs: {
      forge: 'github',
      repo: 'octo-demo/widgets',
      number: '42',
      response_message: 'Checks are already running',
      response_code: 'already_running',
    },
  };

  test('it sits after What with a labelled row for each kept field', () => {
    expect(eventSections(refused, fmt).map((s) => s.title)).toEqual([
      'When',
      'What',
      'Response',
      'Target',
      'Who',
    ]);
    expect(rows(refused, 'Response')).toEqual([
      {
        label: 'Message',
        value: 'Checks are already running',
        code: undefined,
      },
      {
        label: 'Reason code',
        value: 'already_running',
        code: undefined,
      },
    ]);
  });

  test('the kept fields are not listed again under Target', () => {
    expect(rows(refused, 'Target').map((r) => r.label)).toEqual([
      'Forge',
      'Repository',
      'Number',
    ]);
  });

  test('a message with no code draws one row', () => {
    const { response_code: _c, ...attrs } = refused.attrs;
    expect(rows({ ...refused, attrs }, 'Response').map((r) => r.label)).toEqual(
      ['Message'],
    );
  });

  test('an event with no stored response draws no card', () => {
    const { response_message: _m, response_code: _c, ...attrs } = refused.attrs;
    expect(
      eventSections({ ...refused, attrs }, fmt).map((s) => s.title),
    ).not.toContain('Response');
    expect(eventSections(merge, fmt).map((s) => s.title)).not.toContain(
      'Response',
    );
  });

  test('copy as JSON keeps the stored attributes', () => {
    const out = JSON.parse(
      resultsJson(new URLSearchParams(), { cut: false }, [refused]),
    );
    expect(out.events[0].attrs.response_message).toBe(
      'Checks are already running',
    );
    expect(out.events[0].attrs.response_code).toBe('already_running');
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

describe('checksTargetOf', () => {
  const cancel = {
    ...merge,
    subject: 'cancel_run',
    attrs: { ...merge.attrs, run: '9001' },
  };

  test('an event with a run on a pull request names the checks to open', () => {
    expect(checksTargetOf(cancel)).toEqual({
      forge: 'github',
      repo: 'octo-demo/widgets',
      number: 42,
      run: 9001,
    });
  });

  test('an event with no run opens no checks', () => {
    expect(checksTargetOf(merge)).toBeNull();
  });

  test('a run with no pull request number opens no checks', () => {
    const { number: _n, ...attrs } = cancel.attrs;
    expect(checksTargetOf({ ...cancel, attrs })).toBeNull();
  });

  test('a run with no repository opens no checks', () => {
    const { repo: _r, ...attrs } = cancel.attrs;
    expect(checksTargetOf({ ...cancel, attrs })).toBeNull();
  });

  test('a number that is not a whole number opens no checks', () => {
    expect(
      checksTargetOf({ ...cancel, attrs: { ...cancel.attrs, number: '4x' } }),
    ).toBeNull();
  });

  test('a run that is not a whole number opens no checks', () => {
    expect(
      checksTargetOf({ ...cancel, attrs: { ...cancel.attrs, run: 'x1' } }),
    ).toBeNull();
  });
});
