/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveSlug } from '#lib/help/docs-list.js';

// The disclaimer and privacy pages are static prose, so what they claim is
// checked in their source.
// https://github.com/alrayyes/forge-dashboard/issues/6165

const page = (name: string) =>
  readFileSync(
    join(import.meta.dir, 'routes/(app)', name, '+page.svelte'),
    'utf8',
  )
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ');

describe.each(['disclaimer', 'privacy'])('the %s page', (name) => {
  test('does not call the app read-only', () => {
    expect(page(name)).not.toMatch(/read-only|doesn't modify anything/i);
  });

  test('does not claim every change needs a button press', () => {
    expect(page(name)).not.toMatch(/only when you press/i);
  });

  test('says what the app changes without a press', () => {
    expect(page(name)).toMatch(/creates and edits its webhooks/);
    expect(page(name)).toContain('rebase bots');
  });

  test('says which buttons change a repository', () => {
    for (const action of [
      'merge',
      'update',
      'rerun',
      'cancel a run',
      'recreate',
      'auto-merge',
      'close',
      'reopen',
      'comment',
    ])
      expect(page(name)).toContain(action);
  });
});

// The licence opens on a page of the board, so neither page sends a reader to
// a code host, and Privacy points into Help for the webhook credentials.
// https://github.com/alrayyes/forge-dashboard/issues/6659
describe('the licence link', () => {
  const raw = (...parts: string[]) =>
    readFileSync(join(import.meta.dir, ...parts), 'utf8');

  test('on the disclaimer page opens the licence page, not github.com', () => {
    const source = raw('routes/(app)/disclaimer', '+page.svelte');
    expect(source).not.toContain('github.com');
    expect(source).toMatch(/<a\s+href="\/licence\.html"[^>]*>\s*AGPL-3\.0/);
  });

  test('the licence page is a text page that shows the shipped licence', () => {
    const source = raw('routes/(app)/licence', '+page.svelte');
    expect(source).toContain('import TextPage');
    expect(source).toContain('from "virtual:licence"');
    expect(source).not.toContain('github.com');
  });
});

describe('the privacy page webhook link', () => {
  const source = readFileSync(
    join(import.meta.dir, 'routes/(app)/privacy/+page.svelte'),
    'utf8',
  );
  const href = source.match(/href="(\/help\/[^"]+)"/)?.[1];

  test('points into Help, not at a file on a code host', () => {
    expect(href).toBeDefined();
    expect(source).not.toContain('github.com');
  });

  test('names a Help page that exists', () => {
    expect(resolveSlug(href?.replace('/help/', '') ?? '')?.kind).toBe('doc');
  });
});

describe('the privacy page', () => {
  test('says the session cookie is Secure only over HTTPS', () => {
    expect(page('privacy')).toMatch(/Secure when you reach the app over HTTPS/);
  });

  test.each([
    'theme',
    'filter',
    'local storage',
    'session storage',
    'OAuth',
    'GitHub App',
    'passkey',
    'API token',
    'request log',
  ])('covers %s', (subject) => {
    expect(page('privacy').toLowerCase()).toContain(subject.toLowerCase());
  });
});

// The page is the app's own technical description, so each claim is pinned to
// what the code does (#8138). The audit lists the code path for every line.
describe('the privacy page matches what the app does', () => {
  const text = page('privacy');
  const source = readFileSync(
    join(import.meta.dir, 'routes/(app)/privacy/+page.svelte'),
    'utf8',
  );

  test('does not say accounts use passkeys only', () => {
    expect(text).not.toMatch(/Accounts use passkeys/);
    expect(text).toMatch(/GitHub or Forgejo account/);
  });

  test('gives the session and theme cookies their lifetimes', () => {
    expect(text).toContain('It lasts 30 days');
    expect(text).toMatch(/forge-board-filters\s*\) for a year/);
    expect(text).toMatch(/forge-board-theme-pending\s+for 60 seconds/);
  });

  test('names the sign-in attempt cookie and the other cookies', () => {
    for (const name of [
      '__Host-fd_login',
      'forge_dashboard_session',
      'forge-board-theme',
      'forge-board-filters',
    ])
      expect(text).toContain(name);
  });

  test('says what is sealed and by what', () => {
    expect(text).toMatch(
      /Sealing uses AES-256-GCM with the operator's\s+ENCRYPTION_KEY/,
    );
    expect(text).toContain(
      'The client secret, private key and webhook secret of a GitHub App',
    );
  });

  test('says API tokens and MCP use one token and what is recorded', () => {
    expect(text).toContain('An API token you create is kept only as a hash');
    expect(text).toContain('The same token signs an MCP client in');
    expect(text).toContain('never the arguments');
  });

  test('describes the audit log and the request log with their limits', () => {
    expect(text).toContain('Audit log');
    expect(text).toContain('10,000');
    expect(text).toContain('By default it holds 7 days and 100,000 rows');
    expect(text).toContain('SERVER_EVENTS_RETENTION');
  });

  test('says what the database keeps and what stays in memory', () => {
    expect(text).toContain('the database holds a saved copy of each');
    expect(text).toContain(
      'and advisory lists with their titles, stay in memory and go with a restart',
    );
    expect(text).toContain("The body of a delivery isn't stored");
  });

  test('names the operator settings for the outside requests', () => {
    expect(text).toContain('FEDERATED_AVATARS');
    expect(text).toContain('OSV_ADVISORIES');
    expect(text).toContain('api.osv.dev');
    expect(text).toContain('githubstatus.com');
  });

  test('says the server also fetches images from the forge', () => {
    expect(text).toMatch(/embedded in .*descriptions/);
  });

  test('says what an operator can see', () => {
    expect(text).toContain(
      "An operator can read the database, including the two logs above and the cached data, and the server's own log",
    );
  });

  test('every link on the page opens something', () => {
    const hrefs = [...source.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs.length).toBeGreaterThan(3);
    for (const href of hrefs) {
      expect(href).toStartWith('/');
      const slug = href.match(/^\/help\/([a-z0-9-]+)$/)?.[1];
      if (slug) expect(resolveSlug(slug)?.kind).toBe('doc');
      else
        expect(
          existsSync(
            join(
              import.meta.dir,
              'routes/(app)',
              href.slice(1),
              '+page.svelte',
            ),
          ),
        ).toBe(true);
    }
  });
});

// Push notifications hand a message to a service this project does not run.
// https://github.com/alrayyes/forge-dashboard/issues/8043
describe('the privacy page on notifications', () => {
  const text = page('privacy');

  test('says what the server keeps to reach a device', () => {
    expect(text).toMatch(
      /the address its browser's push service gave it and two keys/,
    );
    expect(text).toMatch(/not encrypted at rest/);
    expect(text).toMatch(/signing key .*is encrypted at rest/);
  });

  test('says who the message goes through and what they see', () => {
    expect(text).toMatch(/push service run by the browser's maker/);
    expect(text).toMatch(/encrypted for your device/);
    expect(text).toMatch(/server's IP address/);
    expect(text).toContain('RP_ORIGIN');
  });

  test('says what a notice carries', () => {
    expect(text).toMatch(/repository, branch or pull request number/);
  });

  test('says when a device is forgotten', () => {
    expect(text).toMatch(/turn notifications off/);
  });

  test('does not say the browser talks to nothing else', () => {
    expect(text).not.toContain('Your browser only talks to this dashboard');
  });
});
