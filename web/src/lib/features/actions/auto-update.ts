// A pull request's automatic branch update (#5182): the dialog's switch, the
// write behind it, and the accepted choice drawn over reads that predate it.
// The page passes its lists and what redraws them.
import { mount } from 'svelte';
import {
  type AutoUpdateControl,
  autoUpdateControl,
  PAGE_LINE_ID,
} from '#lib/data/auto-update.js';
import type { AutoUpdateOffer } from '#lib/data/offers.js';
import { domSafeId, prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { buttonEl, el } from '#lib/ui/dom.js';
import Switch from '#lib/ui/Switch.svelte';
import { imposeChoice, postAutoUpdate } from './requests.js';

type Choice = { enabled: boolean | null; seq: number };

// An accepted choice has had its day once a read says the same, or one that
// began after the write answers on its own.
function isOutdated(
  choice: Choice,
  read: NonNullable<PullRequestItem['autoUpdate']>,
  startedSeq: number | undefined,
): boolean {
  if (startedSeq !== undefined && startedSeq > choice.seq) return true;
  return choice.enabled === null
    ? read.source === 'repo'
    : read.source === 'pullRequest' && read.enabled === choice.enabled;
}

// The line under the switch. Where it follows the repo, those words link to
// the repo's switches in Settings (#8509); the link's id keeps focus on it
// across a redraw.
function noteElement(
  control: AutoUpdateControl,
  saving: boolean,
  id: string,
): HTMLElement {
  const text = saving ? 'Saving…' : control.note;
  const note = el('p', 'auto-update-note', text);
  note.setAttribute('role', 'status');
  note.id = `${id}-note`;
  const before = 'Follows the ';
  const words = "repo's setting";
  if (control.disabled || !text.startsWith(`${before}${words}.`)) return note;
  const link = el('a', '', words) as HTMLAnchorElement;
  link.id = `${id}-setting`;
  link.href = '/settings.html#repositories';
  note.replaceChildren(before, link, text.slice(before.length + words.length));
  return note;
}

export function createAutoUpdate(page: {
  /** Why a pull request's last change was refused, by its key. */
  failures: Record<string, string>;
  /** The number of the feed's latest request. */
  seq: () => number;
  /** The lists on the page that hold a copy of the rows. */
  lists: () => PullRequestItem[][];
  /** Asks the server for the board again. */
  refresh: () => Promise<void>;
  drawDialog: () => void;
  /** Draws the rows and the dialog again, the dialog even if it looks equal. */
  redraw: () => void;
  announce: (message: string) => void;
  isSettled: (item: PullRequestItem) => boolean;
  /** The id prefix of the surface in use: the rows, or the open dialog. */
  scope: () => string;
}) {
  // The writes to a pull request's automatic update that are not settled
  // yet, one per pull request. `latest` is what the last click asked for
  // (null: hand it back to the repo). A click while a write is in flight only
  // moves `latest`, and the loop below sends it once the first one lands, so
  // the last click wins and the server never ends on a stale answer. The switch
  // shows `latest` until the board has been read again, so neither a poll nor
  // a slow answer puts the old value back under the user's hand.
  const autoUpdateWrites: Record<string, { latest: boolean | null }> = {};
  // What the server last accepted for a pull request, kept until a read that
  // began after that write says the same or answers on its own. A read that
  // began earlier is stale and would draw the old value again. null is the
  // reset to the repo's setting, whose value this page does not know.
  // The feed's seq is shared by every request (polls, hides, refreshes), so a
  // later read whose snapshot still predates the write is trusted too. That
  // is the trade: it rests on the server finishing its write before it
  // serves any read that arrives after the 204.
  const autoUpdateChoices: Record<string, Choice> = {};

  function withAutoUpdateChoices(
    prs: PullRequestItem[],
    startedSeq: number | undefined,
  ): PullRequestItem[] {
    return prs.map((p) => {
      const key = prKey(p);
      const choice = autoUpdateChoices[key];
      if (!choice || !p.autoUpdate) return p;
      const au = p.autoUpdate;
      if (isOutdated(choice, au, startedSeq)) {
        delete autoUpdateChoices[key];
        return p;
      }
      if (au.unavailable) return p;
      return { ...p, autoUpdate: imposeChoice(au, choice.enabled) };
    });
  }

  // Draws the accepted choice on the rows already on the board, so the switch
  // and the row marker follow the write without waiting for a read.
  function rememberAutoUpdateChoice(
    item: PullRequestItem,
    enabled: boolean | null,
  ) {
    const key = prKey(item);
    autoUpdateChoices[key] = { enabled, seq: page.seq() };
    const patch = (list: PullRequestItem[]) => {
      for (const p of list) {
        if (prKey(p) !== key || !p.autoUpdate || p.autoUpdate.unavailable)
          continue;
        p.autoUpdate = imposeChoice(p.autoUpdate, enabled);
      }
    };
    patch([item]);
    page.lists().forEach(patch);
  }

  // Sends the switch's change, or null to hand the pull request back to its
  // repo's setting. A local write on the server: nothing goes to the forge.
  async function doSetAutoUpdate(
    item: PullRequestItem,
    enabled: boolean | null,
  ) {
    const key = prKey(item);
    const write = autoUpdateWrites[key];
    if (write) {
      write.latest = enabled;
      // The switch has no state of its own: draw it where the press put it.
      page.drawDialog();
      return;
    }
    delete page.failures[key];
    const mine = { latest: enabled };
    autoUpdateWrites[key] = mine;
    page.drawDialog();
    let ok = true;
    let sent: boolean | null;
    let saved: { value: boolean | null } | null = null;
    do {
      sent = mine.latest;
      ok = await postAutoUpdate(item, sent);
      if (ok) saved = { value: sent };
    } while (ok && mine.latest !== sent);
    // Whatever the server accepted last is what it holds, even when a later
    // post in the loop was refused. The dialog settles now; the read that
    // follows can be slow under load and must not hold the switch.
    if (saved) {
      rememberAutoUpdateChoice(item, saved.value);
      void page.refresh();
    }
    if (ok) {
      page.announce(`Automatic updates saved for ${item.repo}#${item.number}.`);
    } else {
      page.failures[key] =
        `Couldn't change automatic updates for ${item.repo}#${item.number}. Try again.`;
      page.announce(page.failures[key]);
    }
    delete autoUpdateWrites[key];
    // The chrome's signature is built from markup, which does not carry the
    // switch's state: force the redraw so a refused change always puts it
    // back to what the server has.
    page.redraw();
  }

  // The dialog's switch for "Auto-update", the same one
  // the rows draw (#6817). The label never changes; the checked state is the
  // state. Where it cannot apply it is aria-disabled, not disabled, so it
  // stays in the keyboard order and its reason is read with it.
  function autoUpdateOption(item: PullRequestItem): HTMLElement | null {
    if (page.isSettled(item)) return null;
    const control = autoUpdateControl(item.autoUpdate, item.kind);
    if (!control) return null;
    const id = `${page.scope()}auto-update-${domSafeId(prKey(item))}`;
    const saving = autoUpdateWrites[prKey(item)];
    const checked =
      saving && saving.latest !== null ? saving.latest : control.checked;
    const wrap = el('div', 'auto-update-option');
    // Carried in the markup, which the footer's redraw check compares.
    wrap.dataset.checked = String(checked);
    if (saving) wrap.setAttribute('aria-busy', 'true');
    // Pressed while a write is out, it still counts: the last press wins, and
    // two presses before a redraw are two flips.
    let now = checked;
    mount(Switch, {
      target: wrap,
      props: {
        label: 'Auto-update',
        checked,
        unavailable: control.disabled,
        onpress: () => {
          now = !now;
          void doSetAutoUpdate(item, now);
        },
        id,
        class: 'auto-update-switch',
        'aria-describedby': `${id}-note`,
      },
    });
    wrap.appendChild(noteElement(control, Boolean(saving), id));
    if (control.canReset && !saving) {
      const reset = buttonEl(
        'row-action row-action-outlined auto-update-reset',
        "Use the repo's setting",
      );
      reset.type = 'button';
      reset.id = `${id}-reset`;
      reset.addEventListener('click', () => void doSetAutoUpdate(item, null));
      wrap.appendChild(reset);
    }
    return wrap;
  }

  // The row's switch beside Auto-merge (#5886): the same state and write as
  // the dialog's, drawn by the row's own component. It shows the press at once.
  function autoUpdateRowOffer(item: PullRequestItem): AutoUpdateOffer | null {
    if (page.isSettled(item)) return null;
    const control = autoUpdateControl(item.autoUpdate, item.kind);
    if (!control) return null;
    const saving = autoUpdateWrites[prKey(item)];
    return {
      on: saving && saving.latest !== null ? saving.latest : control.checked,
      // Locked by the page, the line above the rows says why for all of them.
      title: control.keptBy ? undefined : control.note,
      describedBy: control.keptBy ? PAGE_LINE_ID : undefined,
      unavailable: control.disabled ? control.note : undefined,
      reason: control.rowReason,
      press: (to) => void doSetAutoUpdate(item, to),
    };
  }

  return {
    option: autoUpdateOption,
    rowOffer: autoUpdateRowOffer,
    withChoices: withAutoUpdateChoices,
  };
}
