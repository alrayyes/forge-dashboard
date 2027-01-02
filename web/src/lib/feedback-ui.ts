// Draws feedback.ts's state: the inline status line on a row, the
// bottom-right toast stack, and the one polite live region that speaks each
// event once (#714).
//
// WCAG 4.1.3 Status Messages: a message the user didn't ask to move focus
// to is announced through a role, not by stealing focus. Only
// #feedback-live is live; toasts are plain markup so a
// message isn't read twice. WCAG 2.2.1 Timing Adjustable: nothing that
// needs action (an error, a timeout) auto-dismisses, and a success toast
// pauses while hovered or focused.

import { copyButton } from './copy-details';
import type {
  ActivityEntry,
  BotRequest,
  FeedbackStore,
  Toast,
} from './feedback';
import { swipeDismisses } from './ui/swipe';
import {
  buildWaitChip,
  type Chip,
  carriedWhyOf,
  SETTLED_MS,
  sayCarriedOver,
  settledChip,
  settlesOnRow,
  stalledAnnouncement,
  type WaitKind,
  waitChip,
} from './wait-chip';

// How long a success toast stays before it dismisses itself.
const TOAST_LIFETIME_MS = 6000;

// How long a row's line for a failure that passes by itself (the network
// dropped, a forge answered 502) stays before it clears itself (#1206).
const TRANSIENT_FAILURE_LIFETIME_MS = 10000;

// What the page did to make a row reachable (#723). `cleared` names the
// filters it turned off; `page` is the page it moved to, if it moved.
export type RevealOutcome =
  | { kind: 'gone' }
  | { kind: 'unavailable' }
  | { kind: 'ready'; cleared: string[]; page: number | null };

export type FeedbackUIOptions = {
  revealRow?: (key: string) => RevealOutcome;
  // The "(next refresh in 12s)" / " Refreshing…" text. Only ever shown
  // aria-hidden: a number that changes each second must not be spoken.
  countdownText: () => string;
  // A transient failure line has cleared itself. Whether the write landed is
  // unknown, so the page reads the row again from the server (#1206).
  onTransientFailureCleared?: (entry: ActivityEntry) => void;
  // Check again on a chip that has waited too long: read the row from the
  // server now (#1229).
  onCheckAgain?: () => void;
  // Where to speak while a modal dialog holds the page: its own live region.
  liveTarget?: () => HTMLElement | null;
  // Lines the store doesn't hold, drawn with the row's own: a refused rerun,
  // a failed automatic update.
  rowLines?: (key: string) => HTMLElement[];
};

function node(tag: string, className = '', text = ''): HTMLElement {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

function button(className: string, text: string, label = ''): HTMLElement {
  const b = node('button', className, text) as HTMLButtonElement;
  b.type = 'button';
  if (label) b.setAttribute('aria-label', label);
  return b;
}

function refText(ref: { repo: string; number: number }): string {
  return `${ref.repo}#${ref.number}`;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

// What Show row says about what the page did to reach the row, or '' when it
// did nothing worth saying.
export function revealNotice(outcome: {
  cleared: string[];
  page: number | null;
}): string {
  const said: string[] = [];
  if (outcome.cleared.length > 0)
    said.push(
      `Cleared the ${outcome.cleared.join(' and ')} filter${outcome.cleared.length > 1 ? 's' : ''} to show it.`,
    );
  if (outcome.page !== null) said.push(`Moved to page ${outcome.page}.`);
  return said.join(' ');
}

// A failure or a timeout: the phases that read as a line below the row.
function isLineFailure(entry: ActivityEntry): boolean {
  return entry.phase === 'failed' || entry.phase === 'expired';
}

type ToastTimer = {
  remaining: number;
  startedAt: number;
  handle: number | null;
  hovered: boolean;
  focused: boolean;
  // A finger is on the toast, mid-swipe (#4020).
  dragging?: boolean;
};

export function mountFeedbackUI(
  store: FeedbackStore,
  options: FeedbackUIOptions,
) {
  const live = document.getElementById('feedback-live');
  const toastList = document.getElementById('feedback-toasts');

  // ---- Show row ----
  function rowElement(key: string): HTMLElement | null {
    for (const row of Array.from(
      document.querySelectorAll<HTMLElement>('#pr-rows .row[data-pr-key]'),
    )) {
      if (row.dataset.prKey === key) return row;
    }
    return null;
  }

  function showRow(ref: { key: string; repo: string; number: number }) {
    const outcome = options.revealRow?.(ref.key);
    if (outcome?.kind === 'gone') {
      announce(
        `${refText(ref)}: that pull request is merged or closed, so its row is gone.`,
      );
      return;
    }
    const row = rowElement(ref.key);
    if (!row) {
      announce(
        `${refText(ref)}: that row isn't on the page right now. It may be filtered out, on another page, or gone.`,
      );
      return;
    }
    const said = outcome?.kind === 'ready' ? revealNotice(outcome) : '';
    if (said) announce(`${refText(ref)}: ${said}`);
    row.scrollIntoView({
      block: 'center',
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
    row.focus({ preventScroll: true });
  }

  // ---- the one live region ----
  let announceHandle: number | null = null;
  // While a modal dialog is open the page's own region is ignored by
  // assistive tech, so the dialog can offer its own to speak through.
  function liveRegion(): HTMLElement | null {
    return options.liveTarget?.() ?? live;
  }
  function announce(message: string) {
    const first = liveRegion();
    if (!first) return;
    // Cleared first so the same sentence twice in a row is still two
    // events to a screen reader.
    first.textContent = '';
    if (announceHandle !== null) window.clearTimeout(announceHandle);
    announceHandle = window.setTimeout(() => {
      // Chosen when it is spoken: the dialog may have closed meanwhile.
      const target = liveRegion();
      if (target) target.textContent = message;
      announceHandle = null;
    }, 30);
  }
  const stopAnnouncing = store.onAnnounce(announce);

  // ---- countdown ----
  function countdownNode(): HTMLElement {
    const c = node('span', 'feedback-countdown', options.countdownText());
    c.setAttribute('aria-hidden', 'true');
    return c;
  }

  function tick() {
    for (const c of Array.from(
      document.querySelectorAll<HTMLElement>('.feedback-countdown'),
    )) {
      c.textContent = options.countdownText();
    }
    tickRequested();
    tickWaits();
    syncToasts();
  }

  // ---- bot rebase requests (#707) ----
  function waitedMs(entry: ActivityEntry): number {
    return Math.max(0, Date.now() - entry.startedAt);
  }

  function agoText(entry: ActivityEntry): string {
    const seconds = Math.floor(waitedMs(entry) / 1000);
    return `${seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m`} ago`;
  }

  function tickRequested() {
    for (const el of Array.from(
      document.querySelectorAll<HTMLElement>('.feedback-requested'),
    )) {
      const entry = store
        .entries()
        .find((e) => String(e.id) === el.dataset.entryId);
      if (entry) el.textContent = agoText(entry);
    }
  }

  // ---- waiting chips (#1229) ----
  function chipFor(entry: ActivityEntry): Chip | null {
    if (!entry.kind || entry.inlineCleared) return null;
    if (entry.phase === 'done') {
      // The wait ended well: Settled for a moment, then the row's normal
      // actions. A merge or a close takes the row off the board instead.
      if (!settlesOnRow(entry.kind)) return null;
      if (Date.now() - entry.updatedAt >= SETTLED_MS) return null;
      return settledChip(entry.message);
    }
    if (
      entry.phase !== 'working' &&
      entry.phase !== 'queued' &&
      entry.phase !== 'rebasing'
    )
      return null;
    return waitChip({
      kind: entry.kind,
      phase: entry.phase,
      bot: entry.bot?.bot,
      acknowledged: entry.bot?.acknowledged,
      trigger: entry.bot?.trigger,
      sinceChangeMs: Math.max(0, Date.now() - entry.updatedAt),
    });
  }

  // The one entry whose chip the row shows: the newest.
  function waitFor(key: string): { entry: ActivityEntry; chip: Chip } | null {
    for (const entry of store.entriesFor(key)) {
      const chip = chipFor(entry);
      if (chip) return { entry, chip };
    }
    return null;
  }

  // Said once when a wait turns into Still waiting; the id leaves the set
  // when it stops being one, so a later stall is said again.
  const stalledSaid = new Set<number>();

  // Settled has run its course: the chip goes without a word. True when it
  // was cleared.
  function clearSettled(entry: ActivityEntry, kind: WaitKind): boolean {
    if (!settlesOnRow(kind) || entry.inlineCleared || chipFor(entry))
      return false;
    store.clearInline(entry.id);
    return true;
  }

  function noteStall(
    entry: ActivityEntry,
    kind: WaitKind,
    stalledNow: Set<number>,
  ) {
    if (chipFor(entry)?.state !== 'stalled') return;
    stalledNow.add(entry.id);
    if (stalledSaid.has(entry.id)) return;
    stalledSaid.add(entry.id);
    store.announce(
      `${refText(entry.ref)}: ${stalledAnnouncement(kind, entry.bot?.bot)}`,
    );
  }

  // True when it cleared a settled chip.
  function tickWait(entry: ActivityEntry, stalledNow: Set<number>): boolean {
    if (!entry.kind) return false;
    if (entry.phase === 'done') return clearSettled(entry, entry.kind);
    noteStall(entry, entry.kind, stalledNow);
    return false;
  }

  function tickWaits() {
    const stalledNow = new Set<number>();
    let cleared = false;
    for (const entry of store.entries())
      cleared = tickWait(entry, stalledNow) || cleared;
    for (const id of Array.from(stalledSaid))
      if (!stalledNow.has(id)) stalledSaid.delete(id);
    // A chip's state depends on the clock, so the rows are looked at again.
    // clearInline has already done that for the one it cleared.
    if (!cleared) syncRows();
  }

  function checkAgainButton(entry: ActivityEntry): HTMLElement {
    const b = button(
      'row-action wait-chip-action',
      'Check again',
      `Check again for ${refText(entry.ref)}`,
    );
    b.addEventListener('click', () => options.onCheckAgain?.());
    return b;
  }

  function drawChip(entry: ActivityEntry, chip: Chip): HTMLElement {
    let ago: HTMLElement | undefined;
    if (chip.showAgo) {
      ago = node('span', 'feedback-requested', agoText(entry));
      ago.setAttribute('aria-hidden', 'true');
      ago.dataset.entryId = String(entry.id);
    }
    return buildWaitChip(chip, {
      source: 'feedback',
      subject: refText(entry.ref),
      ago,
      countdown: chip.countdown ? countdownNode() : undefined,
      button:
        chip.action === 'check-again' ? checkAgainButton(entry) : undefined,
    });
  }

  // ---- inline status line ----
  // Only a failure or a timeout reads as a line now; a wait is a chip.
  function lineText(entry: ActivityEntry): string {
    switch (entry.phase) {
      case 'failed':
        return `Failed: ${entry.inline}`;
      case 'expired':
        return `Timed out: ${entry.inline}`;
      default:
        return entry.inline;
    }
  }

  // A failure or a timeout is a line below the row. A wait is a chip, and a
  // successful finish has nothing left to say on the row: it shows up as a
  // toast.
  function inlineEntries(key: string): ActivityEntry[] {
    return store
      .entriesFor(key)
      .filter((e) => isLineFailure(e) && !e.inlineCleared);
  }

  // ---- transient failure lines (#1206) ----
  // WCAG 2.2.1 Timing Adjustable: the line that clears itself holds while
  // it is hovered or has focus, and restarts when that ends. The timers
  // live here, by entry, because every render rebuilds the line.
  const failureTimers = new Map<number, ToastTimer>();

  function expireFailure(id: number) {
    const timer = failureTimers.get(id);
    failureTimers.delete(id);
    if (timer?.handle != null) window.clearTimeout(timer.handle);
    // By id, not by action: a Retry may have replaced the entry since.
    const entry = store.entries().find((e) => e.id === id);
    if (!entry || !entry.transient || entry.phase !== 'failed') return;
    store.clearInline(id);
    options.onTransientFailureCleared?.(entry);
  }

  function startFailureTimer(id: number) {
    const timer = failureTimers.get(id);
    if (!timer || timer.handle !== null) return;
    if (timer.hovered || timer.focused) return;
    timer.startedAt = Date.now();
    timer.handle = window.setTimeout(() => expireFailure(id), timer.remaining);
  }

  function pauseFailureTimer(id: number) {
    const timer = failureTimers.get(id);
    if (!timer || timer.handle === null) return;
    window.clearTimeout(timer.handle);
    timer.handle = null;
    timer.remaining = Math.max(
      1000,
      timer.remaining - (Date.now() - timer.startedAt),
    );
  }

  // Called each time the line is built. The first time starts the clock;
  // a rebuild keeps its progress, and drops any hover or focus the old node
  // can no longer report the end of.
  function watchFailureLine(entry: ActivityEntry, line: HTMLElement) {
    if (!entry.transient || entry.phase !== 'failed') return;
    const id = entry.id;
    let timer = failureTimers.get(id);
    if (!timer) {
      timer = {
        remaining: TRANSIENT_FAILURE_LIFETIME_MS,
        startedAt: 0,
        handle: null,
        hovered: false,
        focused: false,
      };
      failureTimers.set(id, timer);
    }
    const t = timer;
    t.hovered = false;
    t.focused = false;
    line.addEventListener('mouseenter', () => {
      t.hovered = true;
      pauseFailureTimer(id);
    });
    line.addEventListener('mouseleave', () => {
      t.hovered = false;
      startFailureTimer(id);
    });
    line.addEventListener('focusin', () => {
      t.focused = true;
      pauseFailureTimer(id);
    });
    line.addEventListener('focusout', (event) => {
      if (line.contains((event as FocusEvent).relatedTarget as Node | null))
        return;
      t.focused = false;
      startFailureTimer(id);
    });
    startFailureTimer(id);
  }

  function signature(key: string): string {
    const lines = inlineEntries(key)
      .map((e) => `${e.id}|${e.phase}|${e.inline}|${e.commentUrl ?? ''}`)
      .join(';');
    const wait = waitFor(key);
    const chip = wait
      ? `${wait.entry.id}|${wait.entry.phase}|${wait.chip.state}|${wait.entry.bot?.acknowledged ?? ''}`
      : '';
    const own = (options.rowLines?.(key) ?? [])
      .map((line) => line.textContent)
      .join(';');
    return `${lines}#${chip}#${own}`;
  }

  // The failure is dismissed, so its toast goes with it.
  function dismissFailure(actionKey: string, line: HTMLElement) {
    const row = line.closest<HTMLElement>('.row');
    for (const t of store.visibleToasts())
      if (t.actionKey === actionKey) store.dismissToast(t.id);
    store.drop(actionKey);
    // The line is gone with its button: keep focus on the row.
    if (row?.isConnected) row.focus({ preventScroll: true });
  }

  function retryControls(entry: ActivityEntry): HTMLElement[] {
    if (!entry.canRetry || !entry.retry) return [];
    const verb = entry.retryLabel ?? 'Retry';
    const retry = button(
      'row-action row-action-outlined row-feedback-retry',
      verb,
      `${verb} for ${refText(entry.ref)}`,
    );
    const run = entry.retry;
    retry.addEventListener('click', () => run());
    if (!entry.commentUrl) return [retry];
    const open = node(
      'a',
      'row-action row-action-outlined row-feedback-open',
      'Open comment',
    ) as HTMLAnchorElement;
    open.href = entry.commentUrl;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    open.setAttribute(
      'aria-label',
      `Open comment for ${refText(entry.ref)}, opens in a new tab`,
    );
    return [retry, open];
  }

  function dismissButton(entry: ActivityEntry, line: HTMLElement) {
    const dismiss = button(
      'row-action row-action-outlined row-feedback-dismiss',
      'Dismiss',
      `Dismiss failure for ${refText(entry.ref)}`,
    );
    const actionKey = entry.actionKey;
    dismiss.addEventListener('click', () => dismissFailure(actionKey, line));
    return dismiss;
  }

  function buildInlineLine(entry: ActivityEntry): HTMLElement {
    const line = node('div', 'row-feedback-line');
    line.dataset.phase = entry.phase;
    line.appendChild(node('span', 'row-feedback-text', lineText(entry)));
    // Inline entries are failures and timeouts only.
    for (const control of retryControls(entry)) line.appendChild(control);
    if (entry.details)
      line.appendChild(
        copyButton(
          entry.details,
          'row-action row-action-outlined row-feedback-copy',
        ),
      );
    line.appendChild(dismissButton(entry, line));
    watchFailureLine(entry, line);
    return line;
  }

  function buildInline(key: string): HTMLElement | null {
    const entries = inlineEntries(key);
    if (entries.length === 0) return null;
    const wrap = node('div', 'row-feedback');
    for (const entry of entries) wrap.appendChild(buildInlineLine(entry));
    return wrap;
  }

  // Called by the board for every pull request row it draws. A row element
  // that stayed has the row's own chip drawn anew, so one set aside during an
  // earlier draw is stale.
  function decorateDrawnRow(row: HTMLElement, key: string) {
    const slot = row.querySelector<HTMLElement>('.status-cell > .wait-slot');
    if (slot) parked.delete(slot);
    decorateRow(row, key);
  }

  // Also called by syncRows when a drawn row's entries change.
  function decorateRow(row: HTMLElement, key: string) {
    row.dataset.prKey = key;
    row.tabIndex = -1;
    row.dataset.feedbackSig = signature(key);
    const old = row.querySelector(':scope > .row-feedback');
    // The lines are rebuilt, so note which button in them held the focus.
    const held = old?.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset.focusSlot
      : null;
    old?.remove();
    let inline = buildInline(key);
    const own = options.rowLines?.(key) ?? [];
    if (own.length > 0) {
      inline ??= node('div', 'row-feedback');
      inline.append(...own);
    }
    if (inline) row.appendChild(inline);
    if (held) {
      const again = inline?.querySelector<HTMLElement>(
        `[data-focus-slot="${held}"]`,
      );
      (again ?? row).focus({ preventScroll: true });
    }
    decorateChip(row, key);
  }

  // The chip goes in the status cell's slot, which takes room only while a
  // chip is in it, so the card grows once. An armed auto-merge's own chip is
  // in the slot already; an action in flight on the row outranks it while it
  // lasts.
  const parked = new WeakMap<HTMLElement, HTMLElement[]>();
  function decorateChip(row: HTMLElement, key: string) {
    const slot = row.querySelector<HTMLElement>('.status-cell > .wait-slot');
    if (!slot) return;
    // Focus in the slot is on the chip being swapped, or on a button the swap
    // hides: put it on whatever now stands in for it (#3279).
    const held =
      document.activeElement instanceof HTMLElement &&
      slot.contains(document.activeElement);
    // A chip standing in for the row's Cancel auto-merge hands that on, so a
    // refused cancel can give the button its focus back (#4971).
    const cancelling =
      held &&
      (document.activeElement as HTMLElement).dataset.focusSlot ===
        'cancel-auto-merge';
    const wait = swapChips(slot, key);
    if (held) restoreChipFocus(row, slot, key, !!wait, cancelling);
  }

  // Draws the action's chip in the slot, parking the row's own while it
  // stands in; returns the wait it drew, if any.
  function swapChips(slot: HTMLElement, key: string) {
    slot
      .querySelectorAll(':scope > .wait-chip[data-source="feedback"]')
      .forEach((chip) => {
        chip.remove();
      });
    // The row's own chip steps out of the document while an action's chip
    // stands in for it, so one chip label is on the row at a time. It comes
    // back when the action's chip goes.
    const returning = parked.get(slot) ?? [];
    for (const own of returning) slot.appendChild(own);
    parked.delete(slot);
    const wait = waitFor(key);
    if (wait) {
      const own = Array.from(
        slot.querySelectorAll<HTMLElement>(
          ':scope > .wait-chip:not([data-source="feedback"])',
        ),
      );
      for (const chip of own) chip.remove();
      parked.set(slot, own);
      const drawn = drawChip(wait.entry, wait.chip);
      // The row is still old while the action runs, so its chip still says so.
      for (const chip of own)
        if (chip.classList.contains('earlier-data'))
          sayCarriedOver(drawn, carriedWhyOf(chip));
      slot.appendChild(drawn);
    }
    return wait;
  }

  function restoreChipFocus(
    row: HTMLElement,
    slot: HTMLElement,
    key: string,
    waiting: boolean,
    cancelling: boolean,
  ) {
    // A request that went through leaves the returning chips stale until the
    // refreshed board replaces them, so focus skips them for the row's title
    // button (#4729). A failed one restores them and their focus.
    // A plain armed wait draws no chip of its own (#5886), so there may be
    // nothing returning: the request's outcome decides, not the chips.
    const succeeded = !waiting && store.entriesFor(key)[0]?.phase === 'done';
    const title = succeeded
      ? row.querySelector<HTMLElement>("button[id^='details-trigger-']")
      : null;
    if (title) {
      title.focus({ preventScroll: true });
      return;
    }
    if (!slot.contains(document.activeElement))
      refocusSlot(row, slot, cancelling);
  }

  function refocusSlot(
    row: HTMLElement,
    slot: HTMLElement,
    cancelling: boolean,
  ) {
    const next =
      (cancelling
        ? null
        : slot.querySelector<HTMLElement>('.wait-chip button')) ??
      slot.querySelector<HTMLElement>('.wait-chip');
    if (cancelling && next) next.dataset.focusSlot = 'cancel-auto-merge';
    // A refused cancel with no chip to go back to returns focus to the
    // pressed toggle, which is the slot's own button on the row.
    const toggle = cancelling
      ? row.querySelector<HTMLElement>(
          'button[data-focus-slot="cancel-auto-merge"]',
        )
      : null;
    (next ?? toggle)?.focus({ preventScroll: true });
  }

  function syncRows() {
    for (const row of Array.from(
      document.querySelectorAll<HTMLElement>('#pr-rows .row[data-pr-key]'),
    )) {
      const key = row.dataset.prKey ?? '';
      if (row.dataset.feedbackSig !== signature(key)) decorateRow(row, key);
    }
  }

  // ---- toasts ----
  const toastNodes = new Map<number, HTMLElement>();
  const timers = new Map<number, ToastTimer>();

  function startTimer(id: number) {
    const timer = timers.get(id);
    if (!timer || timer.handle !== null) return;
    if (timer.hovered || timer.focused || timer.dragging) return;
    timer.startedAt = Date.now();
    timer.handle = window.setTimeout(
      () => store.dismissToast(id),
      timer.remaining,
    );
  }

  function pauseTimer(id: number) {
    const timer = timers.get(id);
    if (!timer || timer.handle === null) return;
    window.clearTimeout(timer.handle);
    timer.handle = null;
    timer.remaining = Math.max(
      1000,
      timer.remaining - (Date.now() - timer.startedAt),
    );
  }

  // One home for the actions (#6724): while the row's own line is on screen
  // it carries Retry and Copy error, so the toast only tells. With no row on
  // the page (filtered out, another page, gone) the toast keeps them. The
  // answer changes as rows come and go, so it is checked on every render.
  function syncToastActions(item: HTMLElement, toast: Toast) {
    const foot = item.querySelector<HTMLElement>('.feedback-toast-foot');
    if (!foot) return;
    const wanted =
      toast.kind === 'error' &&
      !(toast.ref && rowElement(toast.ref.key) !== null);
    const owned = Array.from(
      foot.querySelectorAll<HTMLElement>('[data-row-action]'),
    );
    if (wanted && owned.length === 0) addToastActions(foot, toast);
    else if (!wanted) removeToastActions(foot, owned);
    foot.hidden = foot.childNodes.length === 0;
  }

  function addToastActions(foot: HTMLElement, toast: Toast) {
    if (toast.retry) {
      const run = toast.retry;
      const retry = button('feedback-link', 'Retry');
      retry.dataset.rowAction = 'retry';
      retry.addEventListener('click', () => {
        store.dismissToast(toast.id);
        run();
      });
      foot.appendChild(retry);
    }
    if (toast.details) {
      const copy = copyButton(toast.details, 'feedback-link');
      copy.dataset.rowAction = 'copy';
      foot.appendChild(copy);
    }
  }

  function removeToastActions(foot: HTMLElement, owned: HTMLElement[]) {
    for (const el of owned) {
      // Focus on a removed button would fall to <body>: Show row is the
      // toast's own next stop.
      if (el.contains(document.activeElement))
        foot.querySelector<HTMLElement>('button')?.focus();
      el.remove();
    }
  }

  function buildToast(toast: Toast): HTMLElement {
    const item = node('li', 'feedback-toast');
    item.dataset.kind = toast.kind;
    const head = node('div', 'feedback-toast-head');
    const subject = toast.ref ? refText(toast.ref) : (toast.title ?? 'Notice');
    head.appendChild(node('span', 'feedback-toast-ref', subject));
    const dismiss = button(
      'feedback-toast-dismiss',
      '×',
      `Dismiss notification for ${subject}`,
    );
    dismiss.addEventListener('click', () => store.dismissToast(toast.id));
    head.appendChild(dismiss);
    item.appendChild(head);
    item.appendChild(node('p', 'feedback-toast-message', toast.message));
    const foot = node('div', 'feedback-toast-foot');
    const ref = toast.ref;
    if (ref) {
      const show = button('feedback-link', 'Show row');
      show.addEventListener('click', () => showRow(ref));
      foot.appendChild(show);
    }
    if (toast.action) {
      const { label, run } = toast.action;
      const act = button('feedback-link', label);
      act.addEventListener('click', run);
      foot.appendChild(act);
    }
    item.appendChild(foot);
    syncToastActions(item, toast);

    if (toast.kind === 'success') {
      const timer: ToastTimer = {
        remaining: TOAST_LIFETIME_MS,
        startedAt: 0,
        handle: null,
        hovered: false,
        focused: false,
      };
      timers.set(toast.id, timer);
      item.addEventListener('mouseenter', () => {
        timer.hovered = true;
        pauseTimer(toast.id);
      });
      item.addEventListener('mouseleave', () => {
        timer.hovered = false;
        startTimer(toast.id);
      });
      item.addEventListener('focusin', () => {
        timer.focused = true;
        pauseTimer(toast.id);
      });
      item.addEventListener('focusout', (event) => {
        if (item.contains((event as FocusEvent).relatedTarget as Node | null))
          return;
        timer.focused = false;
        startTimer(toast.id);
      });
    }
    enableSwipe(item, toast.id);
    return item;
  }

  // Swipe a toast sideways to close it (#4020). Touch and pen only, so a mouse
  // can still select the message. The close button stays: WCAG 2.5.7.
  function enableSwipe(item: HTMLElement, id: number) {
    const SLOP = 8;
    let start: { pointerId: number; x: number } | null = null;
    let dx = 0;
    let moving = false;
    let leaving = false;

    function snapBack() {
      if (!prefersReducedMotion())
        item.style.transition = 'transform 150ms ease-out';
      item.style.transform = '';
      startTimer(id);
    }

    function flingAway() {
      if (prefersReducedMotion()) {
        store.dismissToast(id);
        return;
      }
      leaving = true;
      item.style.transition = 'transform 150ms ease-in';
      item.style.transform = `translateX(${dx < 0 ? '-' : ''}120%)`;
      window.setTimeout(() => store.dismissToast(id), 160);
    }

    function release(dismiss: boolean) {
      const timer = timers.get(id);
      if (timer) timer.dragging = false;
      start = null;
      moving = false;
      if (dismiss) flingAway();
      else snapBack();
    }

    item.addEventListener('pointerdown', (e) => {
      if (leaving || e.pointerType === 'mouse' || !e.isPrimary) return;
      start = { pointerId: e.pointerId, x: e.clientX };
      dx = 0;
      item.style.transition = '';
      const timer = timers.get(id);
      if (timer) {
        timer.dragging = true;
        pauseTimer(id);
      }
    });
    item.addEventListener('pointermove', (e) => {
      if (!start || e.pointerId !== start.pointerId) return;
      dx = e.clientX - start.x;
      if (!moving && Math.abs(dx) < SLOP) return;
      moving = true;
      try {
        item.setPointerCapture(e.pointerId);
      } catch {
        // A pointer the browser doesn't know can't be captured; the drag
        // still works while it stays over the toast.
      }
      item.style.transform = `translateX(${dx}px)`;
    });
    item.addEventListener('pointerup', (e) => {
      if (!start || e.pointerId !== start.pointerId) return;
      release(moving && swipeDismisses(dx, item.offsetWidth));
    });
    item.addEventListener('pointercancel', (e) => {
      if (!start || e.pointerId !== start.pointerId) return;
      release(false);
    });
  }

  function dropGoneToasts(keep: Set<number>) {
    for (const [id, el] of Array.from(toastNodes)) {
      if (keep.has(id)) continue;
      // Focus on a dismissed toast would fall to <body>; hand it to the
      // next sensible place, the Refresh button.
      if (el.contains(document.activeElement))
        document.getElementById('force-refresh-button')?.focus();
      el.remove();
      toastNodes.delete(id);
      const timer = timers.get(id);
      if (timer?.handle != null) window.clearTimeout(timer.handle);
      timers.delete(id);
    }
  }

  // A later state of the same action (#6185): new words, full time again.
  function refreshToastMessage(el: HTMLElement, toast: Toast) {
    const words = el.querySelector('.feedback-toast-message');
    if (!words || words.textContent === toast.message) return;
    words.textContent = toast.message;
    pauseTimer(toast.id);
    const timer = timers.get(toast.id);
    if (timer) timer.remaining = TOAST_LIFETIME_MS;
  }

  function renderToasts() {
    if (!toastList) return;
    const visible = store.visibleToasts();
    dropGoneToasts(new Set(visible.map((t) => t.id)));
    // Newest first, in the DOM too, so reading order matches what's seen.
    let previous: Element | null = null;
    for (const toast of visible) {
      let el = toastNodes.get(toast.id);
      if (!el) {
        el = buildToast(toast);
        toastNodes.set(toast.id, el);
      }
      syncToastActions(el, toast);
      refreshToastMessage(el, toast);
      const expected: ChildNode | null = previous
        ? previous.nextSibling
        : toastList.firstChild;
      if (el !== expected) toastList.insertBefore(el, expected);
      previous = el;
      startTimer(toast.id);
    }
  }

  // Rows come and go with a filter, a page or a snapshot, which isn't a store
  // change, so the toasts follow the board's own row list too.
  function syncToasts() {
    for (const toast of store.visibleToasts()) {
      const el = toastNodes.get(toast.id);
      if (el) syncToastActions(el, toast);
    }
  }
  const rowsHost = document.getElementById('pr-rows');
  const rowsWatch = new MutationObserver(syncToasts);
  if (rowsHost) rowsWatch.observe(rowsHost, { childList: true });

  function render() {
    renderToasts();
    syncRows();
  }
  const stopDrawing = store.subscribe(render);
  render();

  return {
    decorateRow: decorateDrawnRow,
    syncRows,
    tick,
    inlineLines: (key: string) => buildInline(key),
    /** Stops following the store and the list, and drops the pending timers. */
    destroy() {
      stopAnnouncing();
      stopDrawing();
      rowsWatch.disconnect();
      if (announceHandle !== null) window.clearTimeout(announceHandle);
      for (const { handle } of [...timers.values(), ...failureTimers.values()])
        if (handle !== null) window.clearTimeout(handle);
    },
  };
}
