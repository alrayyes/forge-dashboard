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

  test('draws the Docker whale for a container', () => {
    expect(packageMarkOf('container')).toStartWith('M20.5 5A2.5 2.5');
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
