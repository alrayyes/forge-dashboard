// Whether the session check found a session: null until it answers. The app
// layout writes it; a public page reads it to word what it offers a visitor.
// `kind` is how it began, once known: a forge sign-in session can't add a
// passkey or disconnect a forge while one is registered (#6800), or remove the
// last one. `signedInWith` names that forge. `hasPasskey` is null until the
// list has been read. `name` and `login` are who it is, for the account button
// and the More sheet's account row (#8450).
export const session = $state<{
  signedIn: boolean | null;
  kind: 'passkey' | 'forge' | null;
  name: string;
  login: string;
  signedInWith: string;
  hasPasskey: boolean | null;
}>({
  signedIn: null,
  kind: null,
  name: '',
  login: '',
  signedInWith: '',
  hasPasskey: null,
});

// Reads whether a passkey is registered. An answer that doesn't say leaves it
// unknown.
export async function readHasPasskey(): Promise<void> {
  try {
    const res = await fetch('/api/v1/auth/credentials', {
      headers: { Accept: 'application/json' },
    });
    const list: unknown = res.ok ? await res.json() : null;
    if (Array.isArray(list)) session.hasPasskey = list.length > 0;
  } catch {
    // Still unknown, and the control it guards stays locked.
  }
}

export const PASSKEY_REQUIRED = 'sign in with a passkey to do this';
