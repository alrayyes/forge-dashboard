/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { imageSourceFor } from './image-source';

// https://github.com/alrayyes/forge-dashboard/issues/3405
// https://github.com/alrayyes/forge-dashboard/issues/5240
// Which embedded images the page asks the server for. The server decides what
// it will fetch and what it signs; the page only turns an absolute web address
// into a request, and falls back to a link when the server refuses.
const proxied = (forge: string, url: string) =>
  `/api/v1/images?forge=${forge}&url=${encodeURIComponent(url)}`;

describe('imageSourceFor', () => {
  const src = imageSourceFor('forgejo');

  test('asks the server for any absolute web address, whatever the host', () => {
    for (const url of [
      'https://git.example/attachments/abc',
      'https://example.org/a.png',
      'https://user-images.githubusercontent.com/1/a.png',
      'http://git.example:3000/a.png',
    ]) {
      expect(src(url)).toBe(proxied('forgejo', url));
    }
  });

  test('names the forge it was given', () => {
    const url = 'https://example.org/a.png';
    expect(imageSourceFor('github')(url)).toBe(proxied('github', url));
    expect(imageSourceFor('a b')(url)).toBe(proxied('a%20b', url));
  });

  test('never asks for a user-info address, another scheme or a relative one', () => {
    for (const url of [
      'https://git.example@evil.test/a.png',
      'https://user:pw@git.example/a.png',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      'ftp://git.example/a.png',
      '/attachments/abc',
      '//git.example/a.png',
      'not a url',
      '',
    ]) {
      expect(src(url)).toBeNull();
    }
  });
});

describe('imageSourceFor with the item named', () => {
  const attachment = 'https://github.com/user-attachments/assets/1234';
  const enc = encodeURIComponent(attachment);

  test('names an issue or pull request, for the server to decide on', () => {
    const src = imageSourceFor('github', { fullName: 'o/r', number: 7 });
    expect(src(attachment)).toBe(
      `/api/v1/images?forge=github&url=${enc}&fullName=o%2Fr&number=7`,
    );
  });

  test('names the comment an image sits in, ahead of the item', () => {
    const src = imageSourceFor('github', {
      fullName: 'o/r',
      number: 7,
      comment: '4242',
    });
    expect(src(attachment)).toBe(
      `/api/v1/images?forge=github&url=${enc}&fullName=o%2Fr&comment=4242`,
    );
  });

  test('names a release by its tag', () => {
    const src = imageSourceFor('github', { fullName: 'o/r', tag: 'v1.0.0' });
    expect(src(attachment)).toBe(
      `/api/v1/images?forge=github&url=${enc}&fullName=o%2Fr&tag=v1.0.0`,
    );
  });

  test('names the item for every address: only the server knows which it signs', () => {
    const src = imageSourceFor('github', { fullName: 'o/r', number: 7 });
    const other = 'https://user-images.githubusercontent.com/1/a.png';
    expect(src(other)).toBe(
      `${proxied('github', other)}&fullName=o%2Fr&number=7`,
    );
  });
});
