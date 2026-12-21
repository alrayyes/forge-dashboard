// Filling the private key field from a .pem file (#5342). The file is read in
// the browser into the field and goes nowhere else: no upload, no storage. The
// size and kind are checked before it is read, and a refusal names the problem
// without quoting the file's content or the reader's error, since either could
// hold the key.
export const MAX_PEM_BYTES = 16384;

export type PemResult =
  { kind: 'read'; text: string } | { kind: 'refused'; message: string };

type PemFile = Pick<File, 'name' | 'size' | 'type' | 'text'>;

// What GitHub's download is called, and what a browser may report for it.
const NAME = /\.(pem|key)$/i;
const TYPES = new Set([
  'application/x-pem-file',
  'application/pkcs8',
  'application/x-x509-ca-cert',
  'text/plain',
]);

export const hasKeyHeader = (text: string) =>
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text);

const refuse = (message: string): PemResult => ({ kind: 'refused', message });

export async function readPemFile(file: PemFile): Promise<PemResult> {
  if (!NAME.test(file.name) && !TYPES.has(file.type)) {
    return refuse(
      'That is not a .pem file. Choose the file GitHub downloaded when you generated the private key.',
    );
  }
  if (file.size > MAX_PEM_BYTES) {
    return refuse(
      'That file is too large to be a private key (over 16 KB). Choose the .pem file GitHub downloaded.',
    );
  }
  let text: string;
  try {
    text = await file.text();
  } catch {
    return refuse('That file could not be read. Try again, or paste its text.');
  }
  if (
    text.length > MAX_PEM_BYTES ||
    text.includes('\x00') ||
    !hasKeyHeader(text)
  ) {
    return refuse(
      'That file does not hold a private key. Choose the .pem file GitHub downloaded, whose first line starts with -----BEGIN.',
    );
  }
  return { kind: 'read', text };
}
