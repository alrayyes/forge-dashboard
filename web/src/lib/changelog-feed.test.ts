/// <reference types="bun" />
import { afterEach, describe, expect, test } from 'bun:test';
import {
  changesSince,
  readReleases,
  SignedOut,
  withOlder,
} from './changelog-feed';

const release = (version: string) => ({
  version,
  date: '2026-10-05',
  url: '',
  notes: `### Features\n* ${version}`,
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

let asked: string[] = [];
function serve(files: Record<string, unknown>) {
  asked = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = String(input);
    asked.push(path);
    return path in files
      ? Response.json(files[path])
      : new Response('', { status: 500 });
  }) as typeof fetch;
}

const newest = { releases: [release('3.0.0'), release('2.0.0')], total: 3 };
const older = { releases: [release('1.0.0')] };

describe('readReleases', () => {
  test('counts the list itself when no total is given', async () => {
    serve({ '/changelog-older.json': older });
    const got = await readReleases('/changelog-older.json');
    expect(got.total).toBe(1);
  });

  test('passes on the project release the file names', async () => {
    const projectRelease = 'https://github.com/o/r/releases/tag/v1.0.0';
    serve({ '/changelog.json': { ...newest, projectRelease } });
    const got = await readReleases('/changelog.json');
    expect(got.projectRelease).toBe(projectRelease);
  });

  test('fails on an answer that is not ok', async () => {
    serve({});
    expect(readReleases('/changelog.json')).rejects.toThrow('500');
  });
});

describe('withOlder', () => {
  // A new build's older file can repeat releases the open page already has.
  test('adds only the releases not already held', () => {
    const held = [release('3.0.0'), release('2.0.0')];
    const all = withOlder(held, [release('2.0.0'), release('1.0.0')]);
    expect(all.map((r) => r.version)).toEqual(['3.0.0', '2.0.0', '1.0.0']);
  });

  // More than a page of releases deployed since the newest file was read, so
  // the older file starts with ones newer than any held.
  test('stays newest first when the older file is a much newer build', () => {
    const held = [release('3.0.0'), release('2.0.0')];
    const all = withOlder(held, [
      release('5.0.0'),
      release('4.0.0'),
      release('3.0.0'),
      release('2.0.0'),
      release('1.0.0'),
    ]);
    expect(all.map((r) => r.version)).toEqual(['3.0.0', '2.0.0', '1.0.0']);
  });
});

// The server answers a signed-out read by redirecting it to the sign-in page,
// which fetch follows.
describe('a read after the session ended', () => {
  test.each([
    ['redirected to sign-in', { redirected: true, url: '/login.html?next=x' }],
    ['refused', { status: 401, ok: false }],
  ])('goes to sign-in when %s', async (_, answer) => {
    const location = {
      origin: 'https://board.example',
      pathname: '/changelog.html',
      search: '',
      href: '',
    };
    const { window } = globalThis;
    Object.assign(globalThis, { window: { location } });
    globalThis.fetch = (async () =>
      Object.defineProperties(
        new Response('<html>'),
        Object.fromEntries(
          Object.entries(answer).map(([key, value]) => [
            key,
            {
              value: key === 'url' ? location.origin + value : value,
            },
          ]),
        ),
      )) as unknown as typeof fetch;
    try {
      await expect(readReleases('/changelog-older.json')).rejects.toThrow(
        SignedOut,
      );
      expect(location.href).toBe('/login.html?next=%2Fchangelog.html');
    } finally {
      Object.assign(globalThis, { window });
    }
  });
});

describe('changesSince', () => {
  test('reads only the newest file when it reaches back far enough', async () => {
    serve({ '/changelog.json': newest });
    expect(await changesSince('2.0.0', '3.0.0')).toContain('3.0.0');
    expect(asked).toEqual(['/changelog.json']);
  });

  test('reads the older file for a page loaded long ago', async () => {
    serve({ '/changelog.json': newest, '/changelog-older.json': older });
    const notes = await changesSince('1.0.0', '3.0.0');
    expect(notes).toContain('* 2.0.0');
    expect(notes).not.toContain('* 1.0.0');
    expect(asked).toEqual(['/changelog.json', '/changelog-older.json']);
  });

  test('has no answer for a release the changelog does not name', async () => {
    serve({ '/changelog.json': newest, '/changelog-older.json': older });
    expect(await changesSince('0.0.1', '3.0.0')).toBeNull();
  });
});
