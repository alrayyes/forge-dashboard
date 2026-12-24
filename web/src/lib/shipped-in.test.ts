import { expect, test } from 'bun:test';
import { type ShippedRelease, shippedModel, versionOf } from './shipped-in.js';

const release = (
  tag: string,
  extra: Partial<ShippedRelease> = {},
): ShippedRelease => ({
  tag,
  name: '',
  url: `https://example.com/demo/portal/releases/tag/${tag}`,
  publishedAt: '2026-12-01T00:00:00Z',
  prerelease: false,
  ...extra,
});

test('an item no release shipped has no pill and no placeholder', () => {
  expect(shippedModel([])).toBeNull();
  expect(shippedModel(undefined)).toBeNull();
  expect(shippedModel(null)).toBeNull();
});

test('one release is a pill that links to it', () => {
  const model = shippedModel([release('v1.4.0')]);
  expect(model?.first).toEqual({
    label: 'Shipped in v1.4.0',
    href: 'https://example.com/demo/portal/releases/tag/v1.4.0',
    title: 'Shipped in v1.4.0. Opens the release.',
    version: 'v1.4.0',
    tag: 'v1.4.0',
  });
  expect(model?.rest).toEqual([]);
  expect(model?.moreTitle).toBe('');
});

test('a backport shows the first release and lists the rest', () => {
  const model = shippedModel([
    release('v1.4.0'),
    release('v1.3.2'),
    release('v1.2.9'),
  ]);
  expect(model?.first.label).toBe('Shipped in v1.4.0');
  expect(model?.rest.map((r) => r.label)).toEqual([
    'Also in v1.3.2',
    'Also in v1.2.9',
  ]);
  expect(model?.moreTitle).toBe('Also in v1.3.2, v1.2.9');
});

test('a tag with no v gets one, a named release says its name', () => {
  expect(versionOf('2.0.0')).toBe('v2.0.0');
  expect(versionOf('release-9')).toBe('release-9');
  const model = shippedModel([release('2.0.0', { name: 'Spring' })]);
  expect(model?.first.title).toBe(
    'Shipped in v2.0.0, Spring. Opens the release.',
  );
});

test('given where it shipped, the pill says a click opens the dialog', () => {
  const where = { forge: 'github', repo: 'demo/portal' };
  const model = shippedModel([release('v1.4.0'), release('v1.3.2')], where);
  expect(model?.where).toEqual(where);
  expect(model?.first.title).toBe(
    'Shipped in v1.4.0. Opens the release notes here; Ctrl or Cmd click opens it on the forge.',
  );
  expect(model?.rest[0]?.tag).toBe('v1.3.2');
  // Without it there is nothing to open, so the pill stays a plain link.
  expect(shippedModel([release('v1.4.0')])?.where).toBeUndefined();
});

test('a release without a web address is left out', () => {
  expect(
    shippedModel([release('v1', { url: 'javascript:alert(1)' })]),
  ).toBeNull();
});
