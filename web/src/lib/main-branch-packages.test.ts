/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  createPackages,
  type PublishedPackage,
  packagePills,
  withPackageTypes,
} from './main-branch-packages';

// The package pill beside a branch row's release tag (#8051).

const row = (tag?: string) => ({
  forge: 'github',
  fullName: 'demo-lab/portal',
  latestRelease: tag ? { tag } : undefined,
});

const pkg = (
  type: string,
  version: string,
  extra: Partial<PublishedPackage> = {},
): PublishedPackage => ({
  forge: 'github',
  fullName: 'demo-lab/portal',
  type,
  name: 'portal',
  version,
  url: `https://github.com/demo-lab/portal/packages/${type}`,
  at: '2026-12-20T09:00:00Z',
  ...extra,
});

describe('packagePills', () => {
  test('a package of the release version gets a pill naming its type', () => {
    const { pills } = packagePills(row('v2.4.1'), [pkg('npm', '2.4.1')]);

    expect(pills.map((p) => p.type)).toEqual(['npm']);
  });

  test('the pill links to the package and names it for a screen reader', () => {
    const { pills } = packagePills(row('v2.4.1'), [pkg('npm', '2.4.1')]);

    expect(pills[0]).toMatchObject({
      href: 'https://github.com/demo-lab/portal/packages/npm',
      label: 'npm package portal 2.4.1, open',
    });
  });

  test('a leading v on either side does not stop a match', () => {
    expect(
      packagePills(row('2.4.1'), [pkg('npm', 'v2.4.1')]).pills,
    ).toHaveLength(1);
  });

  test('no pill when no package has the release version', () => {
    expect(packagePills(row('v2.4.1'), [pkg('npm', '2.4.0')]).pills).toEqual(
      [],
    );
  });

  test('no pill when the row has no release', () => {
    expect(packagePills(row(), [pkg('npm', '2.4.1')]).pills).toEqual([]);
  });

  test("another repository's package gets no pill", () => {
    const other = pkg('npm', '2.4.1', { fullName: 'demo-lab/other' });

    expect(packagePills(row('v2.4.1'), [other]).pills).toEqual([]);
  });

  test("another forge's repository of the same name gets no pill", () => {
    const other = pkg('npm', '2.4.1', { forge: 'forgejo' });

    expect(packagePills(row('v2.4.1'), [other]).pills).toEqual([]);
  });

  test('two versions of one type give one pill', () => {
    const { pills } = packagePills(row('v2.4.1'), [
      pkg('npm', '2.4.1', { name: 'portal' }),
      pkg('npm', '2.4.1', { name: 'portal-cli' }),
    ]);

    expect(pills).toHaveLength(1);
  });

  test('more than two types show two and count the rest', () => {
    const all = ['npm', 'container', 'maven', 'nuget'].map((t) =>
      pkg(t, '2.4.1'),
    );

    const { pills, more } = packagePills(row('v2.4.1'), all);

    expect([pills.length, more]).toEqual([2, 2]);
  });

  test('the pills come in the same order whichever way the server sent them', () => {
    const a = packagePills(row('v2.4.1'), [
      pkg('npm', '2.4.1'),
      pkg('container', '2.4.1'),
    ]);
    const b = packagePills(row('v2.4.1'), [
      pkg('container', '2.4.1'),
      pkg('npm', '2.4.1'),
    ]);

    expect(a.pills.map((p) => p.type)).toEqual(b.pills.map((p) => p.type));
  });

  test('a package with no link gets a pill that is not a link', () => {
    const { pills } = packagePills(row('v2.4.1'), [
      pkg('npm', '2.4.1', { url: undefined }),
    ]);

    expect(pills[0].href).toBeNull();
  });

  test('a link that is not a web address is not followed', () => {
    const { pills } = packagePills(row('v2.4.1'), [
      pkg('npm', '2.4.1', { url: 'javascript:alert(1)' }),
    ]);

    expect(pills[0].href).toBeNull();
  });
});

describe('createPackages', () => {
  const reply = (body: unknown, ok = true) =>
    Promise.resolve({ ok, json: () => Promise.resolve(body) } as Response);

  test('hands the list it read to onRead', async () => {
    let got: PublishedPackage[] = [];
    const read = createPackages(
      (p) => (got = p),
      () => reply({ packages: [pkg('npm', '2.4.1')] }),
    );

    await read();

    expect(got).toHaveLength(1);
  });

  test('a failed read leaves what was shown', async () => {
    let got: PublishedPackage[] = [pkg('npm', '2.4.1')];
    const read = createPackages(
      (p) => (got = p),
      () => reply({}, false),
    );

    await read();

    expect(got).toHaveLength(1);
  });
});

describe('a release inferred from a deployment', () => {
  const inferred = pkg('pypi', 'v2.4.1', { name: '', url: undefined });
  const publishedRow = { ...row('v2.4.1'), registryReleases: [inferred] };

  test('gets a pill from the row itself, before the packages are read again', () => {
    const { pills } = packagePills(publishedRow, []);

    expect(pills).toEqual([
      { type: 'pypi', href: null, label: 'pypi package v2.4.1' },
    ]);
  });

  test('makes one pill with the same kind from a package event', () => {
    const { pills, more } = packagePills(publishedRow, [pkg('pypi', '2.4.1')]);

    expect(pills.map((p) => p.href)).toEqual([
      'https://github.com/demo-lab/portal/packages/pypi',
    ]);
    expect(more).toBe(0);
  });

  test('counts in the Branches filter', () => {
    expect(withPackageTypes([publishedRow], [])[0]?.packageTypes).toEqual([
      'pypi',
    ]);
  });
});
