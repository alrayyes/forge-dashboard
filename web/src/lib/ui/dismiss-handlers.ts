import type { DisarmReason } from '../data/confirm-arm';

// What closes a menu or an armed step when the person does something else:
// a click away, or Escape. Each takes the document and the page's own
// functions, so nothing here reaches into the page. Each returns what takes
// its listeners off the document.

type Doc = Pick<Document, 'addEventListener' | 'removeEventListener'>;

// The Dependabot Recreate menu opens inline under its button. A click outside
// the split button, or Escape, closes it.
export function dismissBotMenu(
  doc: Doc,
  menu: {
    isOpen: () => boolean;
    close: (focusToggle: boolean) => void;
    signal?: AbortSignal;
  },
): () => void {
  const onClick = (e: MouseEvent) => {
    if (!menu.isOpen()) return;
    if (e.target instanceof Element && e.target.closest('.split-button'))
      return;
    menu.close(false);
  };
  const onKeydown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !menu.isOpen()) return;
    e.stopImmediatePropagation();
    menu.close(true);
  };
  doc.addEventListener('click', onClick);
  doc.addEventListener('keydown', onKeydown);
  const stop = () => {
    doc.removeEventListener('click', onClick);
    doc.removeEventListener('keydown', onKeydown);
  };
  menu.signal?.addEventListener('abort', stop);
  return stop;
}

// A click anywhere but the armed group disarms it, and so does Escape.
export function dismissArmedConfirm(
  doc: Doc,
  arm: {
    armedKey: () => string | null;
    guardActive: (key: string) => boolean;
    disarm: (reason: DisarmReason, key?: string) => boolean;
    inArmedGroup: (target: EventTarget | null) => boolean;
    modalDialogOpen: () => boolean;
    defer: (fn: () => void) => void;
  },
): () => void {
  // Watched in the capture phase, so a handler that stops propagation can't
  // hide it, and acted on after the click has been dispatched: redrawing the
  // row before the target's own handler ran would swallow that click.
  const onClick = (e: MouseEvent) => {
    const armKey = arm.armedKey();
    if (!armKey || arm.inArmedGroup(e.target)) return;
    // The second click of a double-click on Merge or Close lands where
    // the row has just shifted to: the CI pill, say. It isn't a decision
    // to leave, so it neither disarms nor reaches what it landed on
    // (#1286).
    if (arm.guardActive(armKey) && e.detail !== 1) {
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    arm.defer(() => arm.disarm('outside', armKey));
  };
  // Escape on an armed Close ends the confirm.
  const onKeydown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || arm.modalDialogOpen()) return;
    if (arm.disarm('escape')) e.stopImmediatePropagation();
  };
  doc.addEventListener('click', onClick, true);
  doc.addEventListener('keydown', onKeydown);
  return () => {
    doc.removeEventListener('click', onClick, true);
    doc.removeEventListener('keydown', onKeydown);
  };
}
