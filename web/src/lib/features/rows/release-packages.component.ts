import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import type { PublishedPackage } from '#lib/main-branch-packages.js';
import { releasePackages } from '#lib/release-packages.svelte.js';
import ReleaseDetails from './ReleaseDetails.svelte';

// The package pill beside a Releases row's version (#8182). Which package
// belongs to which release is main-branch-packages.test.ts's; this is the row
// part drawing it.

const row = {
  title: 'chore(main): release 2.4.1',
  forge: 'github',
  repo: 'demo/widgets',
};

const published = (over: Partial<PublishedPackage>): PublishedPackage => ({
  forge: 'github',
  fullName: 'demo/widgets',
  type: 'npm',
  name: 'widgets',
  version: '2.4.1',
  url: 'https://example.com/demo/widgets/packages/1',
  at: '2026-12-23T10:00:00Z',
  ...over,
});

const mounted: object[] = [];
function draw(item: { title: string; forge?: string; repo?: string }) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  mounted.push(mount(ReleaseDetails, { target: el, props: { item } }));
  flushSync();
  return el;
}

afterEach(async () => {
  await Promise.all(mounted.splice(0).map((each) => unmount(each)));
  document.body.replaceChildren();
  releasePackages.list = [];
});

const types = (el: HTMLElement) =>
  [...el.querySelectorAll('[data-testid="package-pill"]')].map((p) =>
    p.textContent?.trim(),
  );

test('a package of the release draws its pill after the version', () => {
  releasePackages.list = [published({})];
  const el = draw(row);

  const tag = el.querySelector('button.release-version');
  const pill = el.querySelector<HTMLAnchorElement>(
    'a[data-testid="package-pill"]',
  );
  expect(types(el)).toEqual(['npm']);
  expect(pill?.getAttribute('href')).toBe(
    'https://example.com/demo/widgets/packages/1',
  );
  expect(pill?.getAttribute('aria-label')).toBe(
    'npm package widgets 2.4.1, open',
  );
  expect(
    tag!.compareDocumentPosition(pill!) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

test('a package version written with a v still belongs to the release', () => {
  releasePackages.list = [published({ version: 'v2.4.1' })];

  expect(types(draw(row))).toEqual(['npm']);
});

test('a package of another version, repository or forge draws nothing', () => {
  releasePackages.list = [
    published({ version: '2.4.0' }),
    published({ version: '2.4.10' }),
    published({ fullName: 'demo/other' }),
    published({ forge: 'forgejo' }),
  ];
  const el = draw(row);

  expect(el.querySelector('[data-testid="package-pills"]')).toBeNull();
  expect(el.querySelector('button.release-version')).not.toBeNull();
});

test('two package types show, and a third says +1', () => {
  releasePackages.list = [
    published({ type: 'npm' }),
    published({ type: 'container' }),
    published({ type: 'maven' }),
  ];
  const el = draw(row);

  expect(types(el)).toEqual(['container', 'maven']);
  expect(
    el.querySelector('[data-testid="package-more"]')?.textContent,
  ).toContain('+1');
});

test('exactly two package types say nothing more', () => {
  releasePackages.list = [
    published({ type: 'npm' }),
    published({ type: 'container' }),
  ];
  const el = draw(row);

  expect(types(el)).toEqual(['container', 'npm']);
  expect(el.querySelector('[data-testid="package-more"]')).toBeNull();
});

test('a row that names no repository draws no pill', () => {
  releasePackages.list = [published({})];

  expect(
    draw({ title: row.title }).querySelector('[data-testid="package-pills"]'),
  ).toBeNull();
});

test('a title with no version draws no pill even if a package matches', () => {
  releasePackages.list = [published({ version: '' })];

  expect(draw({ ...row, title: 'Fix a thing' }).childElementCount).toBe(0);
});

test('a package that arrives after the row is drawn appears', () => {
  const el = draw(row);
  expect(types(el)).toEqual([]);

  releasePackages.list = [published({})];
  flushSync();

  expect(types(el)).toEqual(['npm']);
});
