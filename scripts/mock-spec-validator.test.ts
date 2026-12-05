import { describe, expect, test } from 'bun:test';
import { mockFromFulfill } from '../tests/mock-spec/mock-from-fulfill';
import {
  defaultSpecFile,
  loadSpec,
  SpecValidator,
} from '../tests/mock-spec/spec-validator';

const validator = new SpecValidator(loadSpec(defaultSpecFile()));

const ok = (path: string, status: number, body: unknown, method = 'GET') =>
  validator.validate({ method, path, status, body, hasBody: true });

describe('SpecValidator', () => {
  test('accepts a body that matches the documented schema', () => {
    expect(ok('/api/v1/auth/registration-status', 200, { open: true })).toEqual(
      { kind: 'ok' },
    );
  });

  test('rejects a deliberately wrong body', () => {
    const verdict = ok('/api/v1/auth/registration-status', 200, {
      open: 'yes',
    });
    expect(verdict.kind).toBe('violation');
    if (verdict.kind === 'violation') {
      expect(verdict.code).toBe('schema');
      expect(verdict.key).toBe(
        'GET /api/v1/auth/registration-status 200 schema',
      );
    }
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
