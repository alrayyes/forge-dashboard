// Whether the session check found a session: null until it answers. The app
// layout writes it; a public page reads it to word what it offers a visitor.
// `kind` is how it began, once known: a forge sign-in session can't add a
// passkey or disconnect a forge (#6800).
export const session = $state<{
  signedIn: boolean | null;
  kind: 'passkey' | 'forge' | null;
}>({
  signedIn: null,
  kind: null,
});

export const PASSKEY_REQUIRED = 'sign in with a passkey to do this';
