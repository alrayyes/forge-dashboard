// Who is signed in, as the header's account button and the More sheet's account
// row word it (#8450).
export interface Identity {
  name: string;
  login: string;
  kind: 'passkey' | 'forge';
}

// Passkeys sit in Settings until the Account page exists (#8449), which also
// takes this address over.
export const ACCOUNT_HREF = '/settings.html#passkeys';

// What "Signed in" is followed by.
export const signedInWith = (kind: Identity['kind']): string =>
  kind === 'forge' ? 'with a forge account' : 'with a passkey';

// The first letter of the name, a whole code point.
export const initial = (name: string): string =>
  [...name.trim()][0]?.toUpperCase() ?? '';
