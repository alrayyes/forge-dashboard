// What the error page's Copy says about the exception behind it (#8173).
// The page itself shows a generic sentence (rules/error-pages.md); the person
// who presses Copy chose to send the detail, so the copy carries the error's
// name and message and the first frame of its stack, so a report can be traced
// to a file and line. Nothing else of the error goes: no later frames, no
// address, query, token or email.

export type ClientErrorCause = {
  // "TypeError: message", on one line, cut short.
  message: string;
  // "function (/path/file.js:line:col)", or undefined when no stack had one.
  frame?: string;
};

export type RecordedClientError = ClientErrorCause & { status: number };

const MAX_MESSAGE = 200;

const SECRETS: [RegExp, string][] = [
  [/\b(bearer|basic)\s+\S+/gi, '$1 [redacted]'],
  [
    /\b(token|secret|password|passwd|key|authorization|cookie|session)(\s*[=:]\s*)\S+/gi,
    '$1$2[redacted]',
  ],
  [/[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}/gi, '[address]'],
  [/\b[A-Za-z0-9_+/=-]{32,}\b/g, '[redacted]'],
];

// The same scrub, for the other short texts a report carries (its route).
export const scrubText = (text: string): string => clean(text);

function clean(text: string): string {
  const oneLine = text.split(/\r?\n/, 1)[0] ?? '';
  const scrubbed = SECRETS.reduce(
    (out, [re, to]) => out.replace(re, to),
    oneLine,
  );
  return scrubbed.length > MAX_MESSAGE
    ? `${scrubbed.slice(0, MAX_MESSAGE - 1)}…`
    : scrubbed;
}

// "https://host/a/b.js?q#f:7:8" to "/a/b.js:7:8".
function place(raw: string): string {
  const m =
    /^(?:[a-z][a-z0-9+.-]*:\/\/[^/\s]*)?([^?#\s]*)[^:\s]*?((?::\d+){0,2})$/i.exec(
      raw,
    );
  return m ? `${m[1]}${m[2]}` : '';
}

function firstFrame(stack: string | undefined): string | undefined {
  for (const raw of (stack ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    // V8: "at fn (url:1:2)" or "at url:1:2".
    const v8 = /^at\s+(?:(.+?)\s+\()?(.+?)\)?$/.exec(line);
    if (v8) return frame(v8[1], v8[2]);
    // Firefox and Safari: "fn@url:1:2".
    const at = line.indexOf('@');
    if (at > -1)
      return frame(line.slice(0, at) || undefined, line.slice(at + 1));
  }
  return undefined;
}

function frame(fn: string | undefined, where: string): string | undefined {
  const at = place(where);
  if (!at) return undefined;
  return fn ? `${clean(fn)} (${at})` : at;
}

export function clientErrorCause(error: unknown): ClientErrorCause {
  if (error instanceof Error) {
    const name = error.name || 'Error';
    const first = (error.message.split(/\r?\n/, 1)[0] ?? '').trim();
    return {
      message: clean(first ? `${name}: ${first}` : name),
      frame: firstFrame(error.stack),
    };
  }
  if (typeof error === 'string') return { message: clean(error) };
  return { message: 'Non-Error value thrown' };
}

let last: RecordedClientError | undefined;

// Called by handleError with the exception and the status the page will show.
export function recordClientError(error: unknown, status: number): void {
  last = { ...clientErrorCause(error), status };
}

export const lastClientError = (): RecordedClientError | undefined => last;

export function resetClientError(): void {
  last = undefined;
}
