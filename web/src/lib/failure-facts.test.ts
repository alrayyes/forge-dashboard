import { expect, test } from 'bun:test';
import { errorPageFailure, filterSaveFailure } from './failure-facts';
import { loadFailureText } from './load-failure-text';

const time = new Date('2026-12-11T15:09:42.000Z');

test('the error page copies status, path, time and the failing call', () => {
  const text = loadFailureText({
    ...errorPageFailure({
      status: 500,
      path: '/releases.html',
      time,
      call: { status: 502 },
    }),
    version: '9.2.9',
  });
  expect(text).toBe(
    [
      'Error 500',
      'Status: 500',
      'Page: /releases.html',
      'Time: 2026-12-11T15:09:42.000Z',
      'Failing call: GET /api/v1/dashboard (502)',
      'App version: 9.2.9',
    ].join('\n'),
  );
});

test('the error page adds a request id only when it has one', () => {
  const lines = (requestId?: string) =>
    loadFailureText(
      errorPageFailure({ status: 404, path: '/nope', time, requestId }),
    );
  expect(lines()).not.toContain('Request ID');
  expect(lines('abc-123')).toContain('Request ID: abc-123');
});

test('a malformed request id is dropped, never copied', () => {
  for (const bad of ['a b', 'x'.repeat(65), '/a?b=c', 'id\nStatus: 200', '']) {
    expect(
      loadFailureText(
        errorPageFailure({ status: 500, path: '/', time, requestId: bad }),
      ),
    ).not.toContain('Request ID');
    expect(
      loadFailureText(filterSaveFailure({ status: 500, time, requestId: bad })),
    ).not.toContain('Request ID');
  }
});

test('the filters notice adds the request id last, only when it has one', () => {
  const text = loadFailureText(
    filterSaveFailure({ status: 500, time, requestId: 'req-7' }),
  );
  expect(text.split('\n').at(-1)).toBe('Request ID: req-7');
  expect(
    loadFailureText(filterSaveFailure({ status: 500, time })),
  ).not.toContain('Request ID');
});

test('a read that got no answer says network error', () => {
  const text = loadFailureText(
    errorPageFailure({ status: 500, path: '/', time, call: { status: 0 } }),
  );
  expect(text).toContain('Failing call: GET /api/v1/dashboard (network error)');
});

test('the filters notice copies the route, the status and the time', () => {
  expect(loadFailureText(filterSaveFailure({ status: 403, time }))).toBe(
    [
      'Filters were not saved on the server',
      'Request: PUT /api/v1/settings/filter-state',
      'Status: 403',
      'Time: 2026-12-11T15:09:42.000Z',
    ].join('\n'),
  );
  expect(loadFailureText(filterSaveFailure({ status: null, time }))).toContain(
    'Status: network error',
  );
});

test('a field outside the list never reaches the text', () => {
  const secret = 'session=abc; token=xyz; label=private';
  const f = { status: 500, path: '/', time, cookie: secret, token: secret };
  expect(loadFailureText(errorPageFailure(f))).not.toContain('abc');
  const g = { status: 500, time, filters: secret };
  expect(loadFailureText(filterSaveFailure(g))).not.toContain('private');
});

test('an email-shaped piece of the path is replaced, a page name is not', () => {
  const page = (path: string) =>
    loadFailureText(errorPageFailure({ status: 404, path, time }));
  expect(page('/foo@bar.com')).toContain('Page: /[address]');
  expect(page('/releases.html')).toContain('Page: /releases.html');
});

test('the error page copies the exception message and its first frame', () => {
  const text = loadFailureText(
    errorPageFailure({
      status: 500,
      path: '/',
      time,
      cause: {
        message: "TypeError: Cannot read properties of null (reading 'length')",
        frame: 'get pending (/_app/immutable/nodes/2.AbC1.js:10:21)',
      },
    }),
  );
  expect(text).toContain(
    "Error: TypeError: Cannot read properties of null (reading 'length')",
  );
  expect(text).toContain(
    'First frame: get pending (/_app/immutable/nodes/2.AbC1.js:10:21)',
  );
});

test('the error page adds no cause lines when none was recorded', () => {
  const text = loadFailureText(
    errorPageFailure({ status: 500, path: '/', time }),
  );
  expect(text).not.toContain('First frame');
  expect(text).not.toContain('Exception');
});

test('an address quoted by the exception message is scrubbed', () => {
  const text = loadFailureText(
    errorPageFailure({
      status: 500,
      path: '/',
      time,
      cause: {
        message: 'TypeError: Failed to fetch https://forge.example.org/api?x=1',
      },
    }),
  );
  expect(text).toContain('TypeError: Failed to fetch [address]');
  expect(text).not.toContain('forge.example.org');
});
