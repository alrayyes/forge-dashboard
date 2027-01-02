// The armed confirm step (#764): Merge's and Close's second click. One is armed
// at a time; it ends on Cancel, a click anywhere else, Escape, or 8 seconds
// alone. The state lives in confirmArm and the page's action states, not in the
// row's DOM, so a row drawn again comes back still armed. Dependabot's Recreate
// is armed the same way: it discards edits made to the pull request, so it
// never fires on one click.

import {
  CANCEL_HINT_KEYBOARD,
  CANCEL_HINT_TOUCH,
} from '#lib/data/cancel-hint.js';
import {
  CONFIRM_TIMEOUT_MS,
  createConfirmArm,
  type DisarmReason,
} from '#lib/data/confirm-arm.js';
import { domSafeId, prKey } from '#lib/data/pull-key.js';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import * as dismissHandlers from '#lib/ui/dismiss-handlers.js';
import { buttonEl, el, isPending, modalDialogOpen } from '#lib/ui/dom.js';
import { watchConfirmPause } from './confirm-pause.js';
import { mergeActionName } from './merge-offer.js';
import { type ConfirmKind, splitArmKey } from './row-state.js';

export function createConfirmStep(page: {
  states: Record<ConfirmKind, Record<string, ActionState>>;
  render: () => void;
  announce: (message: string) => void;
  /** The id prefix of the surface in use: the rows, or the open dialog. */
  scope: () => string;
  /** Aborted when the page is left. */
  signal: AbortSignal;
}) {
  const { states } = page;

  function onConfirmDisarmed(armKey: string, reason: DisarmReason) {
    const [kind, key] = splitArmKey(armKey);
    if (reason !== 'confirmed' && states[kind][key]?.phase === 'confirming')
      delete states[kind][key];
    // The caller renders for these: it is mid-click, -menu-close or -render.
    if (reason === 'replaced' || reason === 'dropped' || reason === 'confirmed')
      return;
    // Rendering also lets a snapshot the armed row was holding back land.
    page.render();
    if (reason === 'timeout' && kind === 'merge')
      page.announce('Merge confirmation cancelled');
    if (reason === 'cancel' || reason === 'escape')
      document
        .getElementById(`${page.scope()}${kind}-arm-${domSafeId(key)}`)
        ?.focus();
  }
  const confirmArm = createConfirmArm({ onDisarm: onConfirmDisarmed });
  // A countdown left running would draw onto whatever page comes next.
  // "dropped" disarms without a render.
  page.signal.addEventListener('abort', () => confirmArm.disarm('dropped'));

  function armConfirm(kind: ConfirmKind, item: PullRequestItem) {
    const key = prKey(item);
    // The head as drawn at this press; a later push must not slip in.
    states[kind][key] = { phase: 'confirming', headSha: item.headSha };
    confirmArm.arm(`${kind}:${key}`);
    // Merge's button is named after the repo's method, so say that name.
    const button = (kind === 'merge' && mergeActionName(item)) || 'Confirm';
    page.announce(
      `Confirm ${kind} of #${item.number}? Press ${button} or Cancel.`,
    );
  }

  // The second click of a double-click on the original button lands on
  // whichever of the two now sits there, and a held or repeated Enter
  // lands on Confirm: neither is a decision, for either button.
  function tooSoonClick(armKey: string, e: MouseEvent): boolean {
    return confirmArm.guardActive(armKey) && e.detail !== 1;
  }

  function cancelConfirm(
    kind: ConfirmKind,
    item: PullRequestItem,
    e: MouseEvent,
  ) {
    if (tooSoonClick(`${kind}:${prKey(item)}`, e)) return;
    if (!confirmArm.disarm('cancel', `${kind}:${prKey(item)}`)) {
      delete states[kind][prKey(item)];
      page.render();
    }
  }

  // Cancel, Confirm and the countdown line, for either action.
  function confirmGroup(
    kind: ConfirmKind,
    item: PullRequestItem,
    wrap: HTMLElement,
    confirmButton: HTMLButtonElement,
    onConfirm: () => void,
  ) {
    const key = prKey(item);
    const armKey = `${kind}:${key}`;
    wrap.classList.add('confirm-group');
    wrap.dataset.armKey = armKey;
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', `Confirm ${kind} of #${item.number}`);

    confirmButton.addEventListener('click', (e) => {
      if (tooSoonClick(armKey, e)) return;
      // Pending is aria-disabled, which a press still reaches (#3279).
      if (isPending(confirmButton)) return;
      confirmArm.disarm('confirmed', armKey);
      onConfirm();
    });
    wrap.appendChild(confirmButton);

    const cancelButton = buttonEl('row-action cancel', 'Cancel');
    cancelButton.type = 'button';
    cancelButton.addEventListener('click', (e) => {
      cancelConfirm(kind, item, e);
    });
    wrap.appendChild(cancelButton);

    // How to back out without finding Cancel (#767). Plain text, not
    // live: the arming announcement stays the only message spoken.
    const hint = el('span', 'confirm-hint');
    hint.append(
      el('span', 'keyboard-only', CANCEL_HINT_KEYBOARD),
      el('span', 'touch-only', CANCEL_HINT_TOUCH),
    );
    wrap.appendChild(hint);

    // Decoration for sighted users; the announcement carries the rest.
    // Started part-way through when the row was rebuilt mid-countdown.
    const line = el('span', 'confirm-countdown');
    line.setAttribute('aria-hidden', 'true');
    line.style.animationDuration = `${CONFIRM_TIMEOUT_MS}ms`;
    line.style.animationDelay = `-${confirmArm.elapsedMs()}ms`;
    wrap.appendChild(line);
  }

  // The armed step can be on the page twice, on the row and in the open
  // dialog's footer. The countdown follows the one the user can reach.
  function armedGroups(): Element[] {
    const armKey = confirmArm.armedKey();
    if (!armKey) return [];

    return Array.from(document.querySelectorAll('.confirm-group')).filter(
      (group) => (group as HTMLElement).dataset.armKey === armKey,
    );
  }
  function armedGroup(): Element | null {
    const groups = armedGroups();

    return groups.find((g) => g.closest('dialog[open]')) ?? groups[0] ?? null;
  }
  const inArmedGroup = (target: EventTarget | null) =>
    target instanceof Node && armedGroups().some((g) => g.contains(target));

  // The countdown waits while the pointer is over the group or keyboard
  // focus is in it (confirm-pause.ts).
  const confirmPause = watchConfirmPause(
    document,
    {
      inArmedGroup,
      armedGroup,
      pause: () => confirmArm.pause(),
      resume: () => confirmArm.resume(),
    },
    page.signal,
  );

  const stopDismissing = dismissHandlers.dismissArmedConfirm(document, {
    armedKey: () => confirmArm.armedKey(),
    guardActive: (key) => confirmArm.guardActive(key),
    disarm: (reason, key) => confirmArm.disarm(reason, key),
    inArmedGroup,
    modalDialogOpen,
    defer: (fn) => {
      setTimeout(fn, 0);
    },
  });
  page.signal.addEventListener('abort', stopDismissing);

  // A row's controls are built anew on every render, so the group is
  // checked against the DOM afterwards: a pull request that left the board
  // (a filter, a page change) takes its armed state with it.
  function dropWithItsRow(rows: HTMLElement) {
    const dropped = new MutationObserver(() => {
      const armKey = confirmArm.armedKey();
      if (!armKey) return;
      const [, key] = splitArmKey(armKey);
      const present = Array.from(
        rows.querySelectorAll<HTMLElement>('.row[data-pr-key]'),
      ).some((row) => row.dataset.prKey === key);
      if (!present) {
        confirmArm.disarm('dropped', armKey);
        page.render();
        return;
      }
      confirmPause.read();
    });
    dropped.observe(rows, { childList: true, subtree: true });
    page.signal.addEventListener('abort', () => dropped.disconnect());
  }

  return {
    confirmArm,
    armConfirm,
    tooSoonClick,
    cancelConfirm,
    confirmGroup,
    dropWithItsRow,
  };
}
