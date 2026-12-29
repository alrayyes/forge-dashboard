import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// CI and the hooks take Bun from `packageManager`; the image build takes it
// from its base image. The two have to be one version.
const root = path.join(import.meta.dir, '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

test('the Dockerfile builds with the Bun that packageManager names', () => {
  const named: string = JSON.parse(read('package.json')).packageManager;
  const images = [
    ...read('Dockerfile').matchAll(/oven\/bun:(\d+\.\d+\.\d+)/g),
  ].map(([, version]) => `bun@${version}`);

  expect(images).not.toEqual([]);
  expect(images.filter((image) => image !== named.split('+')[0])).toEqual([]);
});
