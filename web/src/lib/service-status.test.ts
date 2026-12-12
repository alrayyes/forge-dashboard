/// <reference types="bun" />
import { expect, test } from 'bun:test';
import {
  createServiceStatus,
  NO_STATUS,
  parseStatus,
  recheckSoon,
  reloadMessage,
  reloadOffered,
  withReading,
} from './service-status';

// What the page learns from GET /api/v1/status: the phase of the service, and
// whether a new release was deployed since the page loaded.

test('reads a well-formed status and nothing else', () => {
  expect(parseStatus({ phase: 'starting', version: '1.2.3' })).toEqual({
    phase: 'starting',
    version: '1.2.3',
  });
  expect(parseStatus({ phase: 'later', version: '1.2.3' })).toBeUndefined();
  expect(parseStatus({ phase: 'ready' })).toBeUndefined();
  expect(parseStatus('ready')).toBeUndefined();
  expect(parseStatus(null)).toBeUndefined();
});

test('the first version seen is the one the page loaded with', () => {
  const first = withReading(NO_STATUS, { phase: 'ready', version: '1.0.0' });
  expect(first.loadedWith).toBe('1.0.0');
  const later = withReading(first, { phase: 'ready', version: '1.1.0' });
  expect(later.loadedWith).toBe('1.0.0');
  expect(later.version).toBe('1.1.0');
});

test('offers a reload only once the version differs', () => {
  const first = withReading(NO_STATUS, { phase: 'ready', version: '1.0.0' });
  expect(reloadOffered(NO_STATUS)).toBe(false);
  expect(reloadOffered(first)).toBe(false);
  expect(
    reloadOffered(withReading(first, { phase: 'stopping', version: '1.0.0' })),
  ).toBe(false);
  expect(
    reloadOffered(withReading(first, { phase: 'starting', version: '1.1.0' })),
  ).toBe(true);
});

test('a check reads the resource, tells the listener, and keeps the state on a failure', async () => {
  const seen: string[] = [];
  let answer: unknown = { phase: 'starting', version: '1.0.0' };
  const status = createServiceStatus({
    read: async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    },
    onChange: (s) => seen.push(`${s.phase}/${reloadOffered(s)}`),
  });
  await status.check();
  expect(status.state.phase).toBe('starting');
  answer = new TypeError('network');
  await status.check();
  expect(status.state.phase).toBe('starting');
  answer = { phase: 'ready', version: '2.0.0' };
  await status.check();
  expect(seen).toEqual(['starting/false', 'ready/true']);
});

test('one check at a time', async () => {
  let calls = 0;
  const status = createServiceStatus({
    read: async () => {
      calls++;
      return { phase: 'ready', version: '1.0.0' };
    },
    onChange: () => {},
  });
  await Promise.all([status.check(), status.check()]);
  expect(calls).toBe(1);
});

test('asks again soon only while not ready and the tab is visible', () => {
  expect(recheckSoon('starting', 'visible')).toBe(true);
  expect(recheckSoon('stopping', 'visible')).toBe(true);
  expect(recheckSoon('ready', 'visible')).toBe(false);
  expect(recheckSoon(undefined, 'visible')).toBe(false);
  expect(recheckSoon('starting', 'hidden')).toBe(false);
});

// The words of the reload prompt: they name the release now running, so a
// reader can tell a deploy from a restart.

test('names the release the service now runs', () => {
  expect(reloadMessage('16.35.0')).toBe(
    'A new version, 16.35.0, is available.',
  );
});

test('falls back to the plain wording when no release is known', () => {
  expect(reloadMessage(undefined)).toBe('A new version is available.');
  expect(reloadMessage('')).toBe('A new version is available.');
});

test('does not name a dev build, which is no release', () => {
  expect(reloadMessage('dev')).toBe('A new version is available.');
});

test('names both releases when the loaded one is known', () => {
  expect(reloadMessage('16.63.3', '16.62.0')).toBe(
    'A new version is available: 16.62.0 becomes 16.63.3.',
  );
});

test('names only the new release when the loaded one is no release', () => {
  expect(reloadMessage('16.63.3', 'dev')).toBe(
    'A new version, 16.63.3, is available.',
  );
  expect(reloadMessage('16.63.3', '')).toBe(
    'A new version, 16.63.3, is available.',
  );
});
