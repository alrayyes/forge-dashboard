// Whether the session check found a session: null until it answers. The app
// layout writes it; a public page reads it to word what it offers a visitor.
// `kind` is how it began, once known: a forge sign-in session can't add a
// passkey or disconnect a forge (#6800). `name` and `login` are who it is, for
// the account button and the More sheet's account row (#8450).
export const session = $state<{
  signedIn: boolean | null;
  kind: 'passkey' | 'forge' | null;
  name: string;
  login: string;
}>({
  signedIn: null,
  kind: null,
  name: '',
  login: '',
});

export const PASSKEY_REQUIRED = 'sign in with a passkey to do this';
