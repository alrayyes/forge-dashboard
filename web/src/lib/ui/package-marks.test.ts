/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { PACKAGE_MARK_TYPES, packageMarkOf } from './package-marks';

// The logo inside a package pill (#8253).

const byName = (a: string, z: string) => a.localeCompare(z);

describe('packageMarkOf', () => {
  test('gives a drawing to every type that has a logo', () => {
    for (const type of PACKAGE_MARK_TYPES) {
      expect(packageMarkOf(type)).toMatch(/^M[-\d.]/);
    }
  });

  test('covers the types the forges publish with a logo of their own', () => {
    expect([...PACKAGE_MARK_TYPES].sort(byName)).toEqual(
      [
        'alpine',
        'arch',
        'cargo',
        'chef',
        'composer',
        'conan',
        'conda',
        'container',
        'cran',
        'debian',
        'go',
        'helm',
        'maven',
        'npm',
        'nuget',
        'pub',
        'pypi',
        'rpm',
        'rubygems',
        'swift',
        'vagrant',
      ].sort(byName),
    );
  });

  // A swap of two types' drawings keeps the key set and uniqueness, so each
  // type pins the start of its own path.
  const STARTS: Record<string, string> = {
    container: 'M20.5 5A2.5 2.5 ',
    npm: 'M1.763 0C.786 0 ',
    composer: 'M16.66 0c-.07 0-',
    pypi: 'M23.922 13.58v3.',
    maven: 'M4.237.001c-.312',
    nuget: 'M1.998.342a1.997',
    rubygems: 'M7.81 7.9l-2.97 ',
    cargo: 'M23.8346 11.7033',
    go: 'M1.811 10.231c-.',
    debian: 'M13.88 12.685c-.',
    rpm: 'M16.009 13.386c1',
    alpine: 'M5.998 1.607L0 1',
    arch: 'M11.39.605C10.37',
    helm: 'M12.337 0c-.475 ',
    conda: 'M12.045.033a12.1',
    conan: 'M11.709 0 0 5.53',
    swift: 'M7.508 0c-.287 0',
    pub: 'M4.105 4.105S9.1',
    vagrant: 'M3.556 0L.392 1.',
    cran: 'M12 2.746c-6.627',
    chef: 'M12.03 0C6.94 0 ',
  };

  test("draws each type its own logo, not another type's", () => {
    expect(Object.keys(STARTS).sort(byName)).toEqual(
      [...PACKAGE_MARK_TYPES].sort(byName),
    );
    for (const [type, start] of Object.entries(STARTS)) {
      expect(packageMarkOf(type)).toStartWith(start);
    }
  });

  test('gives each type its own drawing', () => {
    const paths = PACKAGE_MARK_TYPES.map((t) => packageMarkOf(t));
    expect(new Set(paths).size).toBe(paths.length);
  });

  test('gives no drawing to generic or an unknown type', () => {
    expect(packageMarkOf('generic')).toBeNull();
    expect(packageMarkOf('something-new')).toBeNull();
    expect(packageMarkOf('')).toBeNull();
  });

  test('does not read inherited object keys as types', () => {
    for (const key of [
      '__proto__',
      'constructor',
      'toString',
      'hasOwnProperty',
    ]) {
      expect(packageMarkOf(key)).toBeNull();
    }
  });
});
