// Back (the gesture or the button) closes the open dialog instead of leaving
// the page. A browser with CloseWatcher does this by itself for a modal
// dialog. Elsewhere one history entry stands in while any dialog is open.
//
// The entry is a copy of the router's own state at the same address, so
// SvelteKit reads moving between the two as staying put. That is why this uses
// the History API and not the router's shallow routing.

export type ClosableDialog = { requestClose: () => void };

type BackHistory = {
  readonly state: unknown;
  pushState: (state: unknown, unused: string) => void;
  replaceState: (state: unknown, unused: string, url: string) => void;
  back: () => void;
};

const MARK = 'backClosesDialog';

// `openDialogs` lists the open modal dialogs, the one opened last at the end.
export function createBackCloser(
  history: BackHistory,
  openDialogs: () => ClosableDialog[],
  address: () => string,
) {
  // True between our own back() and the popstate that answers it.
  let retreating = false;
  // The address when the dialog closed: filters picked inside it rewrote the
  // entry's own, and the one under it still has the old one.
  let closedAt: string | undefined;
  const marked = () =>
    Boolean((history.state as Record<string, unknown> | null)?.[MARK]);

  function retreat() {
    retreating = true;
    history.back();
  }

  function sync() {
    if (retreating) return;
    const open = openDialogs().length > 0;
    if (open && !marked()) {
      history.pushState({ ...(history.state as object), [MARK]: true }, '');
    } else if (!open && marked()) {
      closedAt = address();
      retreat();
    }
  }

  function popped() {
    if (retreating) {
      retreating = false;
      if (closedAt !== undefined) {
        history.replaceState(history.state, '', closedAt);
        closedAt = undefined;
      }
      sync();
      return;
    }
    const top = openDialogs().at(-1);
    if (marked()) {
      // An entry left behind by a navigation made from inside a dialog.
      if (!top) retreat();
      return;
    }
    if (!top) return;
    top.requestClose();
    sync();
  }

  return { sync, popped };
}

// What Escape does: the dialog may refuse by cancelling `cancel`.
function asEscape(dialog: HTMLDialogElement): ClosableDialog {
  return {
    requestClose() {
      if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) {
        dialog.close();
      }
    },
  };
}

// Watches every modal dialog on the page, so a new one needs no wiring.
// Returns what stops watching.
export function backClosesDialogs(win: Window & typeof globalThis): () => void {
  if ('CloseWatcher' in win) return () => {};

  let open: HTMLDialogElement[] = [];
  const read = () => {
    const now = [...win.document.querySelectorAll('dialog')].filter((d) =>
      d.matches(':modal'),
    );
    open = [
      ...open.filter((d) => now.includes(d)),
      ...now.filter((d) => !open.includes(d)),
    ];
    return open.map(asEscape);
  };
  const closer = createBackCloser(win.history, read, () => win.location.href);
  const observer = new win.MutationObserver(closer.sync);
  observer.observe(win.document.body, {
    subtree: true,
    childList: true,
    attributeFilter: ['open'],
  });
  // In the capture phase, so the address is put right before a page reads it.
  win.addEventListener('popstate', closer.popped, true);
  closer.sync();

  return () => {
    observer.disconnect();
    win.removeEventListener('popstate', closer.popped, true);
  };
}
