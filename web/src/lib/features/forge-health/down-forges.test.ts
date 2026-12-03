/// <reference types="bun" />
import { afterEach, expect, test } from 'bun:test';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../../forges';
import { downForges } from './unreachable-banner';

// Which forges the unreachable banner names, and what it is told about each.

afterEach(resetForgeCapabilities);

const down = (forge: string, extra: object = {}) => ({
  forge,
  reachable: false,
  errorKind: 'unreachable',
  ...extra,
});
const none = new Set<string>();

test('names only a forge that was asked and did not answer', () => {
  const out = downForges(
    [
      { forge: 'up', reachable: true },
      { forge: 'starting', reachable: false, starting: true },
      down('out'),
    ],
    { readOnly: none },
  );

  expect(out.map((f) => f.forge)).toEqual(['out']);
});

// That forge has the rate limit banner instead (#3719).
test('leaves out a forge held back by its rate limit, by its label', () => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub' } },
  ]);

  const out = downForges([down('github'), down('forgejo')], {
    readOnly: new Set(['GitHub']),
  });

  expect(out.map((f) => f.forge)).toEqual(['forgejo']);
});

test('carries what the banner words', () => {
  registerForgeCapabilities([
    {
      forge: 'github',
      capabilities: {
        label: 'GitHub',
        statusPageUrl: 'https://www.githubstatus.com/',
      },
    },
  ]);
  const providerStatus = {
    indicator: 'minor' as const,
    incidents: ['Slow pushes'],
  };

  const [out] = downForges(
    [down('github', { staleSince: '2026-01-01T06:28:00Z', providerStatus })],
    { recentlyStarted: true, readOnly: none },
  );

  expect(out).toEqual({
    forge: 'github',
    label: 'GitHub',
    statusPageUrl: 'https://www.githubstatus.com/',
    errorKind: 'unreachable',
    staleSince: '2026-01-01T06:28:00Z',
    startupGap: true,
    providerStatus,
    upstreamError: undefined,
  });
});

// A forge that answered with a 5xx is not unreachable, so it says what it
// answered (#3527).
test('keeps what a forge answered only for an upstream error with a status', () => {
  const error = 'GitHub answered 502';
  const answered = (errorKind: string, upstreamStatus?: number) =>
    downForges([down('github', { errorKind, error, upstreamStatus })], {
      readOnly: none,
    })[0].upstreamError;

  expect(answered('upstream_error', 502)).toBe(error);
  expect(answered('upstream_error')).toBeUndefined();
  expect(answered('unreachable', 502)).toBeUndefined();
});

// The server's account of the last refresh passes through as it came (#4977).
test('hands the failure the server sent to the banner', () => {
  const failure = {
    path: 'deadline' as const,
    at: '2026-01-01T09:00:00Z',
    consecutive: 2,
    request: 'refresh' as const,
  };

  const out = downForges([down('out', { failure })], { readOnly: none });

  expect(out[0].failure).toEqual(failure);
});
