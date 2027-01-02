// The dashboard's own X-Request-Id on an /api answer (#6937). The API spec
// (components.headers.XRequestId) allows 1 to 64 letters, digits, `-` or `_`.
// A header is untrusted input, so anything else is dropped, never trimmed or
// repaired. It goes only into the copied failure text, never into a URL.

const SHAPE = /^[A-Za-z0-9_-]{1,64}$/;

export function cleanRequestId(value: string | null | undefined) {
  return value && SHAPE.test(value) ? value : undefined;
}

export function requestIdOf(headers: Headers): string | undefined {
  return cleanRequestId(headers.get('X-Request-Id'));
}
