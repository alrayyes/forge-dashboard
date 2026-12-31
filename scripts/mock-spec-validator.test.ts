import { describe, expect, test } from 'bun:test';
import { mockFromFulfill } from '../tests/mock-spec/mock-from-fulfill';
import { defaultSpecFile, loadSpec } from '../tests/mock-spec/spec-file';
import { SpecValidator } from '../tests/mock-spec/spec-validator';

const validator = new SpecValidator(loadSpec(defaultSpecFile()));

const ok = (path: string, status: number, body: unknown, method = 'GET') =>
  validator.validate({ method, path, status, body, hasBody: true });

describe('SpecValidator', () => {
  test('accepts a body that matches the documented schema', () => {
    expect(
      ok('/api/v1/auth/registration-status', 200, {
        open: true,
        reset: false,
        setupCodeRequired: false,
      }),
    ).toEqual({ kind: 'ok' });
  });

  test('rejects a deliberately wrong body', () => {
    const verdict = ok('/api/v1/auth/registration-status', 200, {
      open: 'yes',
      reset: false,
      setupCodeRequired: false,
    });
    expect(verdict.kind).toBe('violation');
    if (verdict.kind === 'violation') {
      expect(verdict.code).toBe('schema');
      expect(verdict.problems.map((p) => p.key)).toEqual([
        'GET /api/v1/auth/registration-status 200 schema /open type',
      ]);
    }
  });

  test('checks a response the spec takes from its components', () => {
    const limited = (body: unknown) =>
      ok('/api/v1/auth/login/begin', 429, body, 'POST');
    expect(limited({ error: 'too many sign-in attempts' })).toEqual({
      kind: 'ok',
    });
    expect(limited({}).kind).toBe('violation');
  });

  test('names every problem, so a second one is not hidden behind a first', () => {
    const verdict = ok('/api/version', 200, { version: 123 });
    expect(verdict.kind).toBe('violation');
    if (verdict.kind === 'violation') {
      const keys = verdict.problems.map((p) => p.key);
      expect(keys).toContain(
        'GET /api/version 200 schema /apiVersion required',
      );
      expect(keys).toContain('GET /api/version 200 schema /version type');
    }
  });

  test('a literal path without the method falls through to a templated one', () => {
    const small = new SpecValidator({
      paths: {
        '/api/v1/things/all': { get: { responses: { '200': {} } } },
        '/api/v1/things/{id}': { delete: { responses: { '204': {} } } },
      },
    });
    expect(
      small.validate({
        method: 'DELETE',
        path: '/api/v1/things/all',
        status: 204,
        hasBody: false,
      }).kind,
    ).toBe('ok');
  });

  test('rejects a route the spec does not have', () => {
    const verdict = ok('/api/v1/not-a-route', 200, {});
    expect(verdict.kind === 'violation' && verdict.code).toBe('unknown-route');
  });

  test('rejects a status the operation does not document', () => {
    const verdict = ok('/api/v1/auth/registration-status', 418, {});
    expect(verdict.kind === 'violation' && verdict.code).toBe(
      'undocumented-status',
    );
  });

  test('matches a templated path to its operation', () => {
    const verdict = validator.validate({
      method: 'DELETE',
      path: '/api/v1/tokens/abc',
      status: 204,
      hasBody: false,
    });
    expect(verdict.kind).toBe('ok');
  });

  test('rejects a body that is not JSON where JSON is documented', () => {
    const verdict = validator.validate({
      method: 'GET',
      path: '/api/v1/auth/registration-status',
      status: 200,
      body: 'oops',
      hasBody: true,
    });
    expect(verdict.kind === 'violation' && verdict.code).toBe('not-json');
  });
});

describe('mockFromFulfill', () => {
  const req = { method: 'GET', url: 'http://localhost:1/api/v1/x?y=1' };

  test('reads json, status and path without the query', () => {
    expect(mockFromFulfill(req, { json: { a: 1 } })).toEqual({
      method: 'GET',
      path: '/api/v1/x',
      status: 200,
      contentType: 'application/json',
      body: { a: 1 },
      hasBody: true,
    });
  });

  test('parses a JSON string body and keeps other text as text', () => {
    expect(mockFromFulfill(req, { body: '{"a":1}' })?.body).toEqual({ a: 1 });
    expect(mockFromFulfill(req, { body: 'nope' })?.body).toBe('nope');
  });

  test('has no opinion on images, streams or other paths', () => {
    expect(
      mockFromFulfill(req, { contentType: 'image/svg+xml', body: '<svg/>' }),
    ).toBeUndefined();
    expect(
      mockFromFulfill(
        { method: 'GET', url: 'http://h/_app/x.js' },
        { body: 'x' },
      ),
    ).toBeUndefined();
  });

  test('takes status and body from a fetched response', () => {
    const mock = mockFromFulfill(
      req,
      { response: { status: 201 } },
      { headers: { 'Content-Type': 'application/json' }, text: '[1]' },
    );
    expect(mock?.status).toBe(201);
    expect(mock?.body).toEqual([1]);
  });
});
