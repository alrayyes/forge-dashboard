// WebAuthn: base64url <-> ArrayBuffer, browser object <-> server JSON, the
// same shapes login.js's registration flow uses (#355's add-credential
// ceremony, run against an already signed-in account). Duplicated rather than
// shared: login.js is never loaded on the Settings page.
function base64urlToBuffer(base64url: string): ArrayBuffer {
  const padded = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const padding =
    padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4));
  const binary = atob(padded + padding);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function bufferToBase64url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++)
    binary += String.fromCharCode(bytes[i]);
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

// The server's options before the base64url fields are turned into buffers.
type Encoded = { id: string | ArrayBuffer };
type CreationOptionsWire = {
  publicKey: {
    challenge: string | ArrayBuffer;
    user: Encoded;
    excludeCredentials?: Encoded[];
  };
};

export function prepareCreationOptions(
  options: CreationOptionsWire,
): PublicKeyCredentialCreationOptions {
  options.publicKey.challenge = base64urlToBuffer(
    options.publicKey.challenge as string,
  );
  options.publicKey.user.id = base64urlToBuffer(
    options.publicKey.user.id as string,
  );
  if (options.publicKey.excludeCredentials) {
    options.publicKey.excludeCredentials.forEach((c) => {
      c.id = base64urlToBuffer(c.id as string);
    });
  }
  return options.publicKey as unknown as PublicKeyCredentialCreationOptions;
}

export function creationCredentialToJSON(cred: PublicKeyCredential): unknown {
  const response = cred.response as AuthenticatorAttestationResponse;
  return {
    id: cred.id,
    rawId: bufferToBase64url(cred.rawId),
    type: cred.type,
    response: {
      clientDataJSON: bufferToBase64url(response.clientDataJSON),
      attestationObject: bufferToBase64url(response.attestationObject),
    },
    clientExtensionResults: cred.getClientExtensionResults
      ? cred.getClientExtensionResults()
      : {},
  };
}
