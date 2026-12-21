import { describe, expect, test } from 'bun:test';
import { hasKeyHeader, MAX_PEM_BYTES, readPemFile } from './pem-file';

// Built in parts so the secret scanner doesn't take a fake for a key.
const edge = (word: string) => `-----${word} RSA PRIVATE KEY-----`;
const KEY = `${edge('BEGIN')}\nabc\n${edge('END')}\n`;

function file(
  over: Partial<{ name: string; type: string; body: string }> = {},
) {
  const body = over.body ?? KEY;
  const reads = { count: 0 };
  return {
    name: over.name ?? 'demo-app.private-key.pem',
    type: over.type ?? '',
    size: body.length,
    reads,
    text: async () => {
      reads.count++;
      return body;
    },
  };
}

describe('readPemFile', () => {
  test('reads a .pem file into text', async () => {
    expect(await readPemFile(file())).toEqual({ kind: 'read', text: KEY });
  });

  test('takes a file by its type when the name has no extension', async () => {
    const f = file({ name: 'key', type: 'application/x-pem-file' });
    expect((await readPemFile(f)).kind).toBe('read');
  });

  test('refuses another kind of file without reading it', async () => {
    const f = file({ name: 'photo.png', type: 'image/png' });
    const result = await readPemFile(f);
    expect(result.kind).toBe('refused');
    expect(f.reads.count).toBe(0);
  });

  test('refuses a file over the size limit without reading it', async () => {
    const f = file({ body: KEY + 'x'.repeat(MAX_PEM_BYTES) });
    const result = await readPemFile(f);
    expect(result.kind).toBe('refused');
    expect(f.reads.count).toBe(0);
  });

  test('refuses a file that is not a private key, and never echoes it', async () => {
    const secret = 'hunter2-not-a-key';
    const result = await readPemFile(file({ body: secret }));
    expect(result.kind).toBe('refused');
    expect(JSON.stringify(result)).not.toContain(secret);
  });

  test('refuses a public key or certificate', async () => {
    const body = '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----';
    expect((await readPemFile(file({ body }))).kind).toBe('refused');
  });

  test('refuses binary content', async () => {
    const body = `${KEY}\x00\x01`;
    expect((await readPemFile(file({ body }))).kind).toBe('refused');
  });

  test('a read that fails is refused, with no detail from the error', async () => {
    const f = {
      ...file(),
      text: () => Promise.reject(new Error('secret path')),
    };
    const result = await readPemFile(f);
    expect(result.kind).toBe('refused');
    expect(JSON.stringify(result)).not.toContain('secret path');
  });
});

describe('hasKeyHeader', () => {
  test('matches the private key headers GitHub issues and no others', () => {
    expect(hasKeyHeader(KEY)).toBe(true);
    expect(hasKeyHeader('-----BEGIN PRIVATE KEY-----')).toBe(true);
    expect(hasKeyHeader('-----BEGIN PUBLIC KEY-----')).toBe(false);
    expect(hasKeyHeader('key.pem')).toBe(false);
  });
});
