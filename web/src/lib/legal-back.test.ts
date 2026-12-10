/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { backTarget, rememberedOrigin } from './legal-back';

// The link back from Disclaimer and Privacy: where it goes and what it says.
// Nothing off-site or unknown is ever a destination.

const ORIGIN = 'https://board.example';

describe('rememberedOrigin', () => {
  test('names an app page by its address', () => {
    expect(
      rememberedOrigin({
        previous: `${ORIGIN}/issues.html?state=open#top`,
        stored: null,
        origin: ORIGIN,
      }),
    ).toBe('/issues.html');
  });

  test('takes the route form and the front page too', () => {
    const at = (previous: string) =>
      rememberedOrigin({ previous, stored: null, origin: ORIGIN });
    expect(at(`${ORIGIN}/pull-requests`)).toBe('/pull-requests.html');
    expect(at(`${ORIGIN}/`)).toBe('/');
    expect(at(`${ORIGIN}/index.html`)).toBe('/');
  });

  test('keeps the first page when the visitor came from the other legal page', () => {
    for (const previous of [`${ORIGIN}/privacy.html`, `${ORIGIN}/disclaimer`])
      expect(
        rememberedOrigin({ previous, stored: '/bots.html', origin: ORIGIN }),
      ).toBe('/bots.html');
  });

  test.each([
    ['another origin', 'https://evil.example/issues.html'],
    ['a page the app has no link for', `${ORIGIN}/nope.html`],
    ['not a URL at all', 'javascript:alert(1)'],
    ['nothing (opened directly)', ''],
  ])('forgets the stored page for %s', (_name, previous) => {
    expect(
      rememberedOrigin({ previous, stored: '/bots.html', origin: ORIGIN }),
    ).toBeNull();
  });

  test('never keeps a stored value that is not an app page', () => {
    expect(
      rememberedOrigin({
        previous: `${ORIGIN}/privacy.html`,
        stored: 'https://evil.example/',
        origin: ORIGIN,
      }),
    ).toBeNull();
  });
});

describe('backTarget', () => {
  test('names the page you came from', () => {
    expect(backTarget({ signedIn: true, origin: '/issues.html' })).toEqual({
      href: '/issues.html',
      label: 'Back to Issues',
    });
    expect(backTarget({ signedIn: true, origin: '/' })).toEqual({
      href: '/',
      label: 'Back to Branches',
    });
  });

  test('a signed-out visitor goes to sign in, whatever page they came from', () => {
    for (const origin of ['/issues.html', null])
      expect(backTarget({ signedIn: false, origin })).toEqual({
        href: '/login.html',
        label: 'Back to sign in',
      });
  });

  test('opened directly, it goes to the front page', () => {
    expect(backTarget({ signedIn: true, origin: null })).toEqual({
      href: '/',
      label: 'Back to Forge Board',
    });
  });
});
