// Draws feedback.ts's state: the inline status line on a row, the
// bottom-right toast stack, the Activity control and panel, and the one
// polite live region that speaks each event once (#714).
//
// WCAG 4.1.3 Status Messages: a message the user didn't ask to move focus
// to is announced through a role, not by stealing focus. Only
// #feedback-live is live; toasts and the panel are plain markup so a
// message isn't read twice. WCAG 2.2.1 Timing Adjustable: nothing that
// needs action (an error, a timeout) auto-dismisses, and a success toast
// pauses while hovered or focused.

import { copyButton } from './copy-details';
import {
  type ActivityEntry,
  type BotRequest,
  type FeedbackStore,
  isFinished,
  PHASE_LABELS,
  type Toast,
} from './feedback';
import { swipeDismisses } from './swipe';
import {
  buildWaitChip,
  type Chip,
  SETTLED_MS,
  settledChip,
  settlesOnRow,
  stalledAnnouncement,
  waitChip,
} from './wait-chip';

// How long a success toast stays before it dismisses itself.
export const TOAST_LIFETIME_MS = 6000;

// How long a row's line for a failure that passes by itself (the network
// dropped, a forge answered 502) stays before it clears itself (#1206).
export const TRANSIENT_FAILURE_LIFETIME_MS = 10000;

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

type ToastTimer = {
  remaining: number;
  startedAt: number;
  handle: number | null;
  hovered: boolean;
  focused: boolean;
  // A finger is on the toast, mid-swipe (#4020).
  dragging?: boolean;
};

// The Activity control only shows when it has something to list: a recent or
// in-flight action, or one queued for a rate limit reset (#3684).
export function activityControlVisible(
  entryCount: number,
  queuedCount: number,
): boolean {
  return entryCount > 0 || queuedCount > 0;
}

export function mountFeedbackUI(
  store: FeedbackStore,
  options: FeedbackUIOptions,
) {
  const live = document.getElementById('feedback-live');
  const toastList = document.getElementById('feedback-toasts');
  const toggle = document.getElementById(
    'activity-toggle',
  ) as HTMLButtonElement | null;
  const panel = document.getElementById('activity-panel');
  const panelList = panel?.querySelector<HTMLElement>('.activity-list');
  const clearButton =
    panel?.querySelector<HTMLButtonElement>('.activity-clear');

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
    if (outcome?.kind === 'ready') {
      const said: string[] = [];
      if (outcome.cleared.length > 0)
        said.push(
          `Cleared the ${outcome.cleared.join(' and ')} filter${outcome.cleared.length > 1 ? 's' : ''} to show it.`,
        );
      if (outcome.page !== null) said.push(`Moved to page ${outcome.page}.`);
      if (said.length > 0) announce(`${refText(ref)}: ${said.join(' ')}`);
    }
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
  store.onAnnounce(announce);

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

  function tickWaits() {
    const stalledNow = new Set<number>();
    let cleared = false;
    for (const entry of store.entries()) {
      if (!entry.kind) continue;
      if (entry.phase === 'done') {
        // Settled has run its course: the chip goes without a word.
        if (
          settlesOnRow(entry.kind) &&
          !entry.inlineCleared &&
          !chipFor(entry)
        ) {
          store.clearInline(entry.id);
          cleared = true;
        }
        continue;
      }
      if (chipFor(entry)?.state !== 'stalled') continue;
      stalledNow.add(entry.id);
      if (stalledSaid.has(entry.id)) continue;
      stalledSaid.add(entry.id);
      store.announce(
        `${refText(entry.ref)}: ${stalledAnnouncement(entry.kind, entry.bot?.bot)}`,
      );
    }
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
  // toast and in Activity.
  function inlineEntries(key: string): ActivityEntry[] {
    return store
      .entriesFor(key)
      .filter(
        (e) =>
          (e.phase === 'failed' || e.phase === 'expired') && !e.inlineCleared,
      );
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

  // The failures whose error toast is on screen. The toast says the sentence,
  // so the row's line for it stays out of sight and out of the accessibility
  // tree rather than repeat it (#3914). It comes back when the toast goes, so
  // a failure is never left with no visible copy.
  function toastedActions(): Set<string> {
    return new Set(
      store
        .visibleToasts()
        .filter((t) => t.kind === 'error')
        .map((t) => t.actionKey),
    );
  }

  function signature(key: string): string {
    const toasted = toastedActions();
    const lines = inlineEntries(key)
      .map(
        (e) =>
          `${e.id}|${e.phase}|${e.inline}|${e.commentUrl ?? ''}|${toasted.has(e.actionKey)}`,
      )
      .join(';');
    const wait = waitFor(key);
    const chip = wait
      ? `${wait.entry.id}|${wait.entry.phase}|${wait.chip.state}|${wait.entry.bot?.acknowledged ?? ''}`
      : '';
    return `${lines}#${chip}`;
  }

  // `showAll` is the details dialog's: it sits over the toasts, so it keeps
  // every line.
  function buildInline(key: string, showAll = false): HTMLElement | null {
    const entries = inlineEntries(key);
    if (entries.length === 0) return null;
    const toasted = showAll ? new Set<string>() : toastedActions();
    const wrap = node('div', 'row-feedback');
    wrap.hidden = entries.every((e) => toasted.has(e.actionKey));
    for (const entry of entries) {
      const line = node('div', 'row-feedback-line');
      line.hidden = toasted.has(entry.actionKey);
      line.dataset.phase = entry.phase;
      line.appendChild(node('span', 'row-feedback-text', lineText(entry)));
      if (
        (entry.phase === 'failed' || entry.phase === 'expired') &&
        entry.canRetry &&
        entry.retry
      ) {
        const verb = entry.retryLabel ?? 'Retry';
        const retry = button(
          'row-action row-feedback-retry',
          verb,
          `${verb} for ${refText(entry.ref)}`,
        );
        const run = entry.retry;
        retry.addEventListener('click', () => run());
        line.appendChild(retry);
        if (entry.commentUrl) {
          const open = node(
            'a',
            'row-action row-feedback-open',
            'Open comment',
          ) as HTMLAnchorElement;
          open.href = entry.commentUrl;
          open.target = '_blank';
          open.rel = 'noopener noreferrer';
          open.setAttribute(
            'aria-label',
            `Open comment for ${refText(entry.ref)}, opens in a new tab`,
          );
          line.appendChild(open);
        }
      }
      if (
        entry.details &&
        (entry.phase === 'failed' || entry.phase === 'expired')
      )
        line.appendChild(
          copyButton(entry.details, 'row-action row-feedback-copy'),
        );
      if (entry.phase === 'failed' || entry.phase === 'expired') {
        const dismiss = button(
          'row-action row-feedback-dismiss',
          'Dismiss',
          `Dismiss failure for ${refText(entry.ref)}`,
        );
        const actionKey = entry.actionKey;
        dismiss.addEventListener('click', () => store.drop(actionKey));
        line.appendChild(dismiss);
      }
      watchFailureLine(entry, line);
      wrap.appendChild(line);
    }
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
    row.querySelector(':scope > .row-feedback')?.remove();
    const inline = buildInline(key);
    if (inline) row.appendChild(inline);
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
      slot.appendChild(drawChip(wait.entry, wait.chip));
    }
    // A request that went through leaves the returning chips stale until the
    // refreshed board replaces them, so focus skips them for the row's title
    // button (#4729). A failed one restores them and their focus.
    const succeeded =
      !wait &&
      returning.length > 0 &&
      store.entriesFor(key)[0]?.phase === 'done';
    if (held && succeeded) {
      const title = row.querySelector<HTMLElement>(
        "button[id^='details-trigger-']",
      );
      if (title) {
        title.focus({ preventScroll: true });
        return;
      }
    }
    if (!held || slot.contains(document.activeElement)) return;
    const next =
      (cancelling
        ? null
        : slot.querySelector<HTMLElement>('.wait-chip button')) ??
      slot.querySelector<HTMLElement>('.wait-chip');
    if (cancelling && next) next.dataset.focusSlot = 'cancel-auto-merge';
    next?.focus({ preventScroll: true });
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
    if (toast.retry) {
      const run = toast.retry;
      const retry = button('feedback-link', 'Retry');
      retry.addEventListener('click', () => {
        store.dismissToast(toast.id);
        run();
      });
      foot.appendChild(retry);
    }
    if (toast.kind === 'error' && toast.details)
      foot.appendChild(copyButton(toast.details, 'feedback-link'));
    if (foot.childNodes.length > 0) item.appendChild(foot);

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

    function release(dismiss: boolean) {
      const timer = timers.get(id);
      if (timer) timer.dragging = false;
      start = null;
      moving = false;
      if (!dismiss) {
        if (!prefersReducedMotion())
          item.style.transition = 'transform 150ms ease-out';
        item.style.transform = '';
        startTimer(id);
        return;
      }
      if (prefersReducedMotion()) {
        store.dismissToast(id);
        return;
      }
      leaving = true;
      item.style.transition = 'transform 150ms ease-in';
      item.style.transform = `translateX(${dx < 0 ? '-' : ''}120%)`;
      window.setTimeout(() => store.dismissToast(id), 160);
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

  function renderToasts() {
    if (!toastList) return;
    const visible = store.visibleToasts();
    const keep = new Set(visible.map((t) => t.id));
    for (const [id, el] of Array.from(toastNodes)) {
      if (keep.has(id)) continue;
      // Focus on a dismissed toast would fall to <body>; hand it to the
      // next sensible place, the Activity control.
      if (el.contains(document.activeElement)) toggle?.focus();
      el.remove();
      toastNodes.delete(id);
      const timer = timers.get(id);
      if (timer?.handle != null) window.clearTimeout(timer.handle);
      timers.delete(id);
    }
    // Newest first, in the DOM too, so reading order matches what's seen.
    let previous: Element | null = null;
    for (const toast of visible) {
      let el = toastNodes.get(toast.id);
      if (!el) {
        el = buildToast(toast);
        toastNodes.set(toast.id, el);
      }
      const expected: ChildNode | null = previous
        ? previous.nextSibling
        : toastList.firstChild;
      if (el !== expected) toastList.insertBefore(el, expected);
      previous = el;
      startTimer(toast.id);
    }
  }

  // ---- activity control and panel ----
  function activityItem(entry: ActivityEntry): HTMLElement {
    const item = node('li', 'activity-item');
    item.dataset.phase = entry.phase;
    const head = node('div', 'activity-item-head');
    head.appendChild(node('span', 'activity-ref', refText(entry.ref)));
    head.appendChild(node('span', 'activity-phase', PHASE_LABELS[entry.phase]));
    item.appendChild(head);
    const body = node(
      'p',
      'activity-message',
      `${entry.label}: ${entry.message}`,
    );
    if (entry.phase === 'queued') {
      body.appendChild(document.createTextNode(' '));
      body.appendChild(countdownNode());
    }
    item.appendChild(body);
    const show = button('feedback-link', 'Show row');
    show.addEventListener('click', () => {
      closePanel(false);
      showRow(entry.ref);
    });
    item.appendChild(show);
    return item;
  }

  const bar = toggle?.closest<HTMLElement>('.activity-bar') ?? null;
  let queuedCount = 0;
  function syncVisibility(entryCount: number) {
    if (!bar) return;
    const show = activityControlVisible(entryCount, queuedCount);
    if (!show && !bar.hidden && bar.contains(document.activeElement)) {
      // A control that vanishes under focus would drop it to the body.
      document.getElementById('force-refresh-button')?.focus();
    }
    if (!show && panel && !panel.hidden) closePanel(false);
    bar.hidden = !show;
  }

  function setQueuedCount(count: number) {
    queuedCount = count;
    syncVisibility(store.entries().length);
  }

  let panelSig = '';
  function renderPanel() {
    const entries = store.entries();
    if (toggle) toggle.textContent = `Activity ${entries.length}`;
    syncVisibility(entries.length);
    if (clearButton)
      clearButton.disabled = !entries.some((e) => isFinished(e.phase));
    if (!panelList) return;
    const sig = entries.map((e) => `${e.id}|${e.phase}|${e.message}`).join(';');
    if (sig === panelSig) return;
    panelSig = sig;
    panelList.replaceChildren();
    if (entries.length === 0) {
      panelList.appendChild(node('li', 'activity-empty', 'No actions yet.'));
      return;
    }
    for (const entry of entries) panelList.appendChild(activityItem(entry));
  }

  function openPanel() {
    if (!panel || !toggle) return;
    panel.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
  }

  function closePanel(returnFocus: boolean) {
    if (!panel || !toggle || panel.hidden) return;
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    if (returnFocus) toggle.focus();
  }

  toggle?.addEventListener('click', () => {
    if (panel?.hidden) openPanel();
    else closePanel(true);
  });
  clearButton?.addEventListener('click', () => store.clearFinished());
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && panel && !panel.hidden) closePanel(true);
  });
  document.addEventListener('click', (event) => {
    if (!panel || panel.hidden) return;
    const target = event.target as Node;
    if (panel.contains(target) || toggle?.contains(target)) return;
    closePanel(false);
  });

  function render() {
    renderToasts();
    renderPanel();
    syncRows();
  }
  store.subscribe(render);
  render();

  return {
    decorateRow: decorateDrawnRow,
    syncRows,
    tick,
    inlineLines: (key: string) => buildInline(key, true),
    setQueuedCount,
  };
}
