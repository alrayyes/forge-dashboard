// Leaving Settings with edits that are not saved asks first (#6206). The page
// leaves on purpose in a few places, after its own warning or because the
// session ended; those call allowLeaving so the same leave isn't asked twice.

let allowed = false;

export function allowLeaving(): void {
  allowed = true;
}
export function leaveAllowed(): boolean {
  return allowed;
}
export function resetLeave(): void {
  allowed = false;
}

export function shouldAskBeforeLeaving(nav: {
  unsaved: boolean;
  // SvelteKit's navigation type: "leave" closes, reloads or goes elsewhere.
  type: string;
  from: string;
  to: string | null;
}): boolean {
  if (!nav.unsaved || allowed) return false;
  // Switching group changes the hash and stays on the page.
  if (nav.type !== 'leave' && nav.to === nav.from) return false;
  return true;
}
