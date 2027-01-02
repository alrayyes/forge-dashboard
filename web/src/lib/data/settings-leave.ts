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

/** What the page does with a navigation: let it go, or cancel it. */
export function decideLeave(args: {
  unsavedIds: readonly string[];
  nav: {
    type: string;
    willUnload: boolean;
    from: string;
    to: string | null;
  };
  confirm: () => boolean;
}): 'go' | 'cancel' {
  const { unsavedIds, nav } = args;
  // A leave the page chose that did not unload (a client-side navigation, not
  // the browser leaving) has not used its exemption, so it must not outlive it.
  if (allowed && !nav.willUnload) allowed = false;
  if (
    !shouldAskBeforeLeaving({
      unsaved: unsavedIds.length > 0,
      type: nav.type,
      from: nav.from,
      to: nav.to,
    })
  )
    return 'go';
  // The browser asks for itself on unload; cancel() makes it do so.
  if (nav.willUnload) return 'cancel';
  return args.confirm() ? 'go' : 'cancel';
}
