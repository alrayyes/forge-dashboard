// The body a mocked action endpoint refuses with, with the three fields
// api/openapi.yaml requires (ActionError) filled in one place. A spec states
// the ones it is about: a body with only a `message` or only an `error`
// gets the other from it, and the code is `unknown`, as the server sends for
// a refusal it has no name for. What a spec states wins.
export const actionError = <T extends { error?: string; message?: string }>(
  over: T,
) => ({
  error: over.message ?? '',
  message: over.error ?? '',
  code: 'unknown',
  ...over,
});
