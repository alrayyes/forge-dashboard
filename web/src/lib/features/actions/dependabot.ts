// A pull request's Dependabot commands (#5182): what the row and the dialog
// draw of Rebase and Recreate, the request a press sends, and the row's menu.
import {
  type ActionRequestError,
  readActionFailure,
} from '#lib/action-error.js';
import { findAction } from '#lib/allowed-actions.js';
import { CONFIRM_TIMEOUT_MS, type ConfirmArm } from '#lib/confirm-arm.js';
import type { Loose } from '#lib/data/api.js';
import { domSafeId, prKey } from '#lib/data/pull-key.js';
import { goToSignIn } from '#lib/data/sign-in.js';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import {
  DEPENDABOT_ACTION_LABELS,
  dependabotActionKey,
  dependabotButtonDecision,
} from '#lib/dependabot-action.js';
import { isEarlierData } from '#lib/earlier-data.js';
import type { FeedbackStore } from '#lib/feedback.js';
import { dependabotBlockedReason } from '#lib/forge-lock.js';
import type { LockInfo } from '#lib/lock-info.js';
import type { DependabotCommand, DependabotOffer } from '#lib/offers.js';
import { buttonEl, isPending, markPending } from '#lib/ui/dom.js';
import { requestedAnnouncement } from '#lib/wait-chip.js';
import { actionRef, botLineInfo, queuedBotLabel } from './row-state.js';

export function createDependabot(page: {
  /** The state of each command, by pull request and command. */
  states: Record<string, ActionState>;
  /** The Recreate that is waiting for its second press, by pull request. */
  recreateState: Record<string, ActionState>;
  feedback: FeedbackStore;
  /** Tells a bulk run that this row has been asked for. */
  markSent: (key: string) => void;
  /** What a row's state keeps about a request just sent. */
  queuedInfo: (item: PullRequestItem) => ActionState['queued'];
  /** Records that the server has taken the request. */
  confirm: (key: string) => void;
  render: () => void;
  /** Draws the board again, keeping focus where it was. */
  redraw: () => void;
  focusWaitChip: (key: string) => void;
  refusal: (
    item: PullRequestItem,
    err: ActionRequestError,
    fkey: string,
    what: string,
    setState: (next: ActionState) => void,
    options: { actionName: string },
  ) => void;
  proactiveLock: (item: PullRequestItem) => LockInfo | null;
  /** The id prefix of the surface in use: the rows, or the open dialog. */
  scope: () => string;
  statusAreaId: (item: PullRequestItem) => string;
  earlierWhyId: (item: PullRequestItem) => string;
  armConfirm: (kind: 'recreate', item: PullRequestItem) => void;
  confirmArm: () => ConfirmArm;
  /** The dialog footer's button for an offer. */
  button: (offer: DependabotOffer) => HTMLElement;
}) {
  // The other command is left out from the moment one is queued, not once the
  // response lands. Focus goes back to the button that was clicked. Recreate's
  // confirm is gone once the request is queued, so focus goes to the Recreate
  // button that takes its place.
  function drawQueued(
    item: PullRequestItem,
    action: 'rebase' | 'recreate',
    button: HTMLButtonElement,
    focusWasOnConfirm: boolean,
  ) {
    // In a row the Recreate button lives in a menu that is closed by now, so
    // the row's own controls are the fallbacks, in order.
    const safe = domSafeId(prKey(item));
    const focusIds =
      action === 'recreate'
        ? [
            button.id.replace('recreate-confirm-', 'dependabot-recreate-'),
            `recreate-arm-${safe}`,
            `details-trigger-${safe}`,
          ]
        : [button.id];
    // Confirming already redrew the confirm away, so the caller says whether
    // the focus was on it. A mouse click or a retry from the toast was not.
    const hadFocus = focusWasOnConfirm || document.activeElement === button;
    page.render();
    if (hadFocus) focusFirst(focusIds, prKey(item));
  }

  function focusFirst(ids: string[], key: string) {
    const target = ids.map((id) => document.getElementById(id)).find(Boolean);
    if (target) target.focus();
    // The row draws no button for a request made; the chip holds focus.
    else page.focusWaitChip(key);
  }

  // Rebase has no confirm step — same reasoning as doUpdateBranch: it only
  // asks Dependabot to redo its own routine, reversible work, not a merge.
  // Recreate discards edits, so its caller arms a confirm first.
  function send(
    item: PullRequestItem,
    action: 'rebase' | 'recreate',
    button: HTMLButtonElement,
    focusWasOnConfirm = false,
  ): Promise<boolean> {
    const key = dependabotActionKey(prKey(item), action);
    // Either command takes the row from a Rebase all still on its way.
    page.markSent(prKey(item));
    page.states[key] = {
      phase: 'queued',
      queued: page.queuedInfo(item),
    };
    markPending(button, true);
    button.textContent = queuedBotLabel(action === 'rebase');
    const fkey = `dependabot:${key}`;
    page.feedback.start({
      actionKey: fkey,
      ref: actionRef(item),
      label: DEPENDABOT_ACTION_LABELS[action],
      kind: action === 'rebase' ? 'bot-rebase' : 'bot-recreate',
      phase: 'queued',
      inline: `Dependabot ${action} requested`,
      message: `Dependabot ${action} requested.`,
      bot: action === 'rebase' ? botLineInfo('Dependabot') : undefined,
      retry: () => send(item, action, buttonEl('row-action')),
    });
    drawQueued(item, action, button, focusWasOnConfirm);

    // Stays "queued" — Dependabot acts on its own schedule, so the button
    // holds until the next snapshot lands (applySnapshot clears it) rather
    // than inviting a second comment. No immediate /api/v1/dashboard/refresh,
    // unlike doMerge/doUpdateBranch: posting the comment doesn't change
    // anything about this pull request itself.
    const requested = (alreadyAsked = false) => {
      page.confirm(key);
      page.feedback.update(fkey, {
        toast: true,
        ...(alreadyAsked && {
          message: `Dependabot ${action} requested.`,
        }),
        announce: requestedAnnouncement(
          action === 'rebase' ? 'bot-rebase' : 'bot-recreate',
          'Dependabot',
        ),
      });
      page.redraw();
    };

    return fetch('/api/v1/pull-requests/dependabot-action', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        forge: item.forge,
        fullName: item.repo,
        number: item.number,
        action,
      } satisfies Loose<
        'PullRequestDependabotActionRequest',
        { forge: string }
      >),
    })
      .then((res) => {
        if (res.status === 401) {
          goToSignIn();
          throw new Error('session expired');
        }
        if (res.status === 204) return null;
        return readActionFailure(res).then((err) => {
          throw err;
        });
      })
      .then(() => {
        requested();
        return true;
      })
      .catch((err: ActionRequestError) => {
        // Another tab, or an earlier click, got there first. That is the
        // state the user asked for.
        if (err.code === 'already_requested') {
          requested(true);
          return true;
        }
        page.refusal(
          item,
          err,
          fkey,
          `ask Dependabot to ${action}`,
          (next) => {
            page.states[key] = next;
          },
          { actionName: `dependabot-${action}` },
        );
        return false;
      });
  }

  function lockedCommand(
    item: PullRequestItem,
    action: 'rebase' | 'recreate',
    decision: { lock: string | LockInfo; printNote: boolean },
  ): DependabotCommand {
    // The row's status block already says the same words (a stale forge
    // blocks every action with the reason it gives Merge), so the pair is
    // described by it and prints no second copy (#4187). A status with a
    // next line says more than the lock does, so that one keeps its own note.
    const reason =
      typeof decision.lock === 'string' ? decision.lock : decision.lock.reason;
    const described =
      page.scope() === '' &&
      item.status &&
      !item.status.next &&
      item.status.message === reason
        ? isEarlierData(item.status)
          ? page.earlierWhyId(item)
          : page.statusAreaId(item)
        : undefined;
    return {
      kind: 'locked',
      label: DEPENDABOT_ACTION_LABELS[action],
      reason,
      printed: decision.printNote && !described,
      describedBy: described,
    };
  }

  function openCommand(
    item: PullRequestItem,
    action: 'rebase' | 'recreate',
  ): DependabotCommand {
    return {
      kind: 'open',
      action,
      id: `${page.scope()}dependabot-${action}-${domSafeId(prKey(item))}`,
      label: DEPENDABOT_ACTION_LABELS[action],
      pressedLabel: action === 'rebase' ? queuedBotLabel(true) : undefined,
      press: (button) => {
        if (action === 'rebase') {
          void send(item, action, button);
          return;
        }
        botMenuOpen = null;
        page.armConfirm('recreate', item);
        page.render();
        document
          .getElementById(
            `${page.scope()}recreate-confirm-${domSafeId(prKey(item))}`,
          )
          ?.focus();
      },
    };
  }

  // What the row and the pop-up each draw of one command. "requested" once
  // the bot has been asked: the row's wait chip says so, and only the pop-up
  // lists the button, locked. "confirm" while Recreate is armed.
  function command(
    item: PullRequestItem,
    action: 'rebase' | 'recreate',
    // Print the reason of a locked entry beside it, for the menu, where a
    // hover bubble would be clipped and a touch screen has no hover.
    printReason = false,
  ): DependabotCommand | 'confirm' | 'requested' | null {
    const decision = dependabotButtonDecision({
      prKey: prKey(item),
      action,
      states: page.states,
      blockedReason: dependabotBlockedReason(item),
      serverEntry: () =>
        findAction(
          item,
          action === 'rebase' ? 'dependabot_rebase' : 'dependabot_recreate',
        ),
      proactive: () => page.proactiveLock(item),
      confirmingRecreate:
        page.recreateState[prKey(item)]?.phase === 'confirming',
      printReason,
    });
    if (decision.kind === 'hidden') return null;
    if (decision.kind === 'confirm') return 'confirm';
    if (decision.kind === 'locked')
      return lockedCommand(item, action, decision);

    // The row's wait chip says the request is made; a dead button beside it
    // says it twice (#4548). The pop-up lists it as locked with its reason.
    return decision.queued ? 'requested' : openCommand(item, action);
  }

  // The pop-up's button for one command, which the footer draws from the
  // row's own component. It lists Rebase and Recreate as two buttons, so
  // each is an offer on its own, and a locked one prints its reason, which a
  // hover bubble at the footer's edge would clip.
  function button(
    item: PullRequestItem,
    action: 'rebase' | 'recreate',
  ): HTMLElement | null {
    const found = command(item, action);
    if (found === null) return null;
    if (found === 'confirm') return page.button(recreateConfirmOffer(item));
    if (found === 'requested')
      return page.scope() === ''
        ? null
        : page.button({
            kind: 'single',
            main: {
              kind: 'locked',
              label: queuedBotLabel(action === 'rebase'),
              reason: 'The bot has your request. No need to ask again.',
              id: `${page.scope()}dependabot-${action}-${domSafeId(prKey(item))}`,
              printed: true,
            },
          });
    return page.button({
      kind: 'single',
      main:
        found.kind === 'locked'
          ? { ...found, printed: !found.describedBy }
          : found,
    });
  }

  // ---- the row's split button ----
  // Rebase is the common, safe command and stays the main button. Recreate
  // is the heavier fallback, so it sits in a menu behind a chevron. The
  // menu opens inline, under the button, so a row never clips it. Which
  // pull request's menu is open lives here and not in the DOM, because a
  // poll builds the row's controls anew.
  let botMenuOpen: string | null = null;

  function closeBotMenu(focusToggle: boolean) {
    const key = botMenuOpen;
    if (key === null) return;
    botMenuOpen = null;
    page.render();
    if (focusToggle)
      document.getElementById(`recreate-arm-${domSafeId(key)}`)?.focus();
  }

  // The row's Dependabot control, as plain values: the row draws it
  // (DependabotButton.svelte). The pop-up's footer draws the same component
  // from an offer of its own, one command at a time.
  function offer(item: PullRequestItem): DependabotOffer | null {
    const main = command(item, 'rebase');
    if (main === null || main === 'requested' || main === 'confirm')
      return null;
    const recreate = command(item, 'recreate', true);
    const key = prKey(item);
    // Armed: the confirm step stands in for the whole split button.
    if (recreate === 'confirm') return recreateConfirmOffer(item);
    const safe = domSafeId(key);
    const open = botMenuOpen === key;
    const toggleId = `recreate-arm-${safe}`;
    const menuId = `dependabot-menu-${safe}`;
    return {
      kind: 'split',
      main,
      recreate:
        recreate === null || recreate === 'requested'
          ? null
          : { ...recreate, id: `recreate-item-${safe}` },
      toggleId,
      menuId,
      open,
      toggle: () => {
        botMenuOpen = open ? null : key;
        page.render();
        const again = document.getElementById(toggleId);
        if (botMenuOpen === null) again?.focus();
        else
          document
            .getElementById(menuId)
            ?.querySelector<HTMLElement>('button')
            ?.focus();
      },
    };
  }

  // The Recreate confirm step, for the row and the pop-up's footer, which
  // each draw it.
  function recreateConfirmOffer(item: PullRequestItem): DependabotOffer {
    const key = prKey(item);
    const scope = page.scope();
    const armKey = `recreate:${key}`;
    // The second click of a double-click on the original button lands on
    // whichever of the two now sits there, and a held or repeated Enter
    // lands on Confirm: neither is a decision, for either button.
    const tooSoon = (e: MouseEvent) =>
      page.confirmArm().guardActive(armKey) && e.detail !== 1;
    return {
      kind: 'confirm',
      id: `${scope}recreate-confirm-${domSafeId(key)}`,
      noteId: `${scope}recreate-note-${domSafeId(key)}`,
      armKey,
      groupLabel: `Confirm recreate of #${item.number}`,
      durationMs: CONFIRM_TIMEOUT_MS,
      elapsedMs: page.confirmArm().elapsedMs(),
      confirm: (event, button) => {
        // Before the redraw takes the confirm away.
        const onConfirmButton = document.activeElement === button;
        if (tooSoon(event)) return;
        // Pending is aria-disabled, which a press still reaches (#3279).
        if (isPending(button)) return;
        page.confirmArm().disarm('confirmed', armKey);
        delete page.recreateState[key];
        void send(item, 'recreate', button, onConfirmButton);
      },
      cancel: (event) => {
        if (tooSoon(event)) return;
        if (!page.confirmArm().disarm('cancel', armKey)) {
          delete page.recreateState[key];
          page.render();
        }
      },
    };
  }

  return {
    send,
    command,
    button,
    offer,
    closeMenu: closeBotMenu,
    isMenuOpen: () => botMenuOpen !== null,
  };
}
