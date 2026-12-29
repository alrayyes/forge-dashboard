import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// The hooks run Go inside a pinned golang image with GOTOOLCHAIN=local, so an
// image older than go.mod's `go` directive fails every push that runs it.
const root = path.join(import.meta.dir, '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

const images = (file: string) =>
  [
    ...read(file).matchAll(
      /golang:(\d+\.\d+\.\d+)[^\s@]*@sha256:[0-9a-f]{64}/g,
    ),
  ].map(([image, version = '']) => ({ file, image, version }));

const pins = [...new Bun.Glob('scripts/*.sh').scanSync(root)].flatMap(images);

test('the hook scripts pin a golang image no older than go.mod asks for', () => {
  const wanted = read('go.mod').match(/^go (\S+)$/m)?.[1] ?? '';

  expect(wanted).not.toBe('');
  expect(pins).not.toEqual([]);
  expect(
    pins.filter(({ version }) => Bun.semver.order(version, wanted) < 0),
  ).toEqual([]);
});

test('the hook scripts run the golang image the Dockerfile builds with', () => {
  const built = images('Dockerfile').map(({ image }) => image);

  expect(built).toHaveLength(1);
  expect(pins.filter(({ image }) => image !== built[0])).toEqual([]);
});
