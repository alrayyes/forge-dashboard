// The dashboard's release version, as the footer learned it from the server.
// Copy reads it synchronously, because a clipboard write has to follow the
// press without a fetch in between. Unset until the footer has it, and for a
// development build.

let version: string | undefined;

export function setAppVersion(next: string | undefined) {
  version = next;
}

export function appVersion(): string | undefined {
  return version;
}
