// The plain text the Copy beside a failed load's Retry puts on the clipboard:
// the error line and what the page asked for, enough to paste into a ticket or
// a chat. It holds no token, no instance address and nothing of the sign-in or
// the session; a caller passes only the facts below.

export type LoadFailure = {
  // The line the panel shows.
  error: string;
  // The forge's neutral display name, as the page already shows it.
  forge?: string;
  repository?: string;
  branch?: string;
  pullRequest?: number;
  // More facts, one per line, after the error line. Each goes through the same
  // scrub as the error.
  facts?: string[];
  // Lines a caller builds from a fixed list of fields, such as a path or a
  // status, written as given. The scrub would take a page name like
  // /releases.html for a host. A caller passes nothing it didn't pick by name.
  exact?: string[];
  // The release the page runs, when the footer has learned it.
  version?: string;
  // When the failure was shown, so a pasted copy lines up with the server's
  // event log (#7470).
  at?: Date;
};

// A forge's own message can quote the address it was reached at: a URL, a host,
// an IP with or without a port, or the "lookup <host>" of a DNS failure. Each
// is replaced, in this order, so a longer form goes before the part inside it.
const HEX = '[0-9a-f]{1,4}';
const ADDRESSES = [
  /https?:\/\/[^\s"'<>)\]]+/gi,
  // An email address, before its domain is taken for a host name.
  /[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}/gi,
  // IPv6, bracketed with a port, compressed, or written in full.
  /\[[0-9a-f:.]+\](?::\d+)?/gi,
  new RegExp(
    `(?<![\\w:])(?:${HEX}(?::${HEX}){0,6})?::(?:${HEX}(?::${HEX}){0,6})?(?!\\w)`,
    'gi',
  ),
  new RegExp(`(?<![\\w:])(?:${HEX}:){7}${HEX}(?!\\w)`, 'gi'),
  /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g,
  // A dotted host name, and a bare name with a port.
  /\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?\b/gi,
  /\b[a-z][a-z0-9-]*:\d{2,5}\b/gi,
];
const LOOKUP = /\b(lookup )\S+/gi;

const scrub = (line: string) =>
  ADDRESSES.reduce((text, re) => text.replace(re, '[address]'), line).replace(
    LOOKUP,
    '$1[address]',
  );

export function loadFailureText(f: LoadFailure): string {
  const lines = [
    scrub(f.error),
    ...(f.facts ?? []).map(scrub),
    ...(f.exact ?? []),
  ];
  if (f.forge) lines.push(`Forge: ${f.forge}`);
  if (f.repository) lines.push(`Repository: ${f.repository}`);
  if (f.branch) lines.push(`Branch: ${f.branch}`);
  if (f.pullRequest !== undefined)
    lines.push(`Pull request: #${f.pullRequest}`);
  if (f.version) lines.push(`App version: ${f.version}`);
  // A caller that names its own Time line has said when; a second one would
  // only differ by the few milliseconds between the two clocks (#8173).
  if (f.at && !f.exact?.some((l) => l.startsWith('Time: ')))
    lines.push(`Time: ${f.at.toISOString()}`);
  return lines.join('\n');
}
