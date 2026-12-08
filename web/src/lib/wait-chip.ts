// The waiting chip (#1229): one status chip in a pull request row's action
// area for every "something is happening, hold on" state: a bot rebase, an
// Update branch, a merge or a close in flight, an armed auto-merge that is
// merging or has stopped, and the two ends of a wait (Settled, Still waiting).
// A row that only waits on the forge (checking for conflicts, say) gets
// mergeWaitChip(), the same chip, with its button in the action column (#4663,
// #5064). A plain armed wait and a wait on CI draw none: the toggle and the CI
// pill say those (#5886). The exception is an armed wait on CI where the chip
// doubles as Update branch (#4942).
//
// All of the wording lives here, so the states read alike: an icon, a bold
// label of at most three words, a lighter second line naming the actor or the
// reason, and the fuller explanation as a tooltip. waitChip() and friends are
// pure; buildWaitChip() draws one. feedback-ui.ts decides when a chip shows
// for an action, Dashboard.svelte for an armed auto-merge.

import { forgeLabelOf } from './forges';
import { tipDismiss } from './tip-dismiss';
import {
  ARMED_WORD,
  type SwapPhase,
  swapDetail,
  swapLabel,
  swapName,
  tapOutcome,
} from './wait-chip-swap';

// How long a wait runs with no change before the chip says so.
export const STILL_WAITING_MS = 120_000;

// How long Settled stays before the row returns to its normal actions.
export const SETTLED_MS = 4_000;

export type WaitKind =
  | 'bot-rebase'
  | 'bot-recreate'
  | 'update-branch'
  | 'merge'
  | 'close'
  | 'reopen'
  | 'enable-auto-merge'
  | 'cancel-auto-merge'
  | 'cancel-bot-rebase';

export type WaitPhase = 'working' | 'queued' | 'rebasing';

// The kinds that leave the row in place when they finish. A merge or a close
// takes the row off the board, so there is nothing to settle on.
export function settlesOnRow(kind: WaitKind): boolean {
  return (
    kind === 'bot-rebase' || kind === 'bot-recreate' || kind === 'update-branch'
  );
}

export type ChipIcon = 'spinner' | 'hourglass' | 'check' | 'retry' | 'alert';

// What a chip offers, if anything. The button itself is the caller's: only it
// knows what the click does.
export type ChipAction = 'check-again' | 'disarm' | 'cancel' | 'arm';

export type Chip = {
  // 'stopped' is no wait: an armed auto-merge that needs a person (#4601).
  state: 'waiting' | 'stalled' | 'settled' | 'stopped';
  icon: ChipIcon;
  // At most three words.
  label: string;
  // The lighter line: the actor or the reason. May be empty when a ticking
  // part (ago, countdown) carries it.
  detail: string;
  // The fuller explanation, shown on hover and on keyboard focus.
  tooltip: string;
  // A "45s ago" that keeps ticking after the detail.
  showAgo: boolean;
  // A "Next refresh in 12s" that keeps ticking after the detail.
  countdown: boolean;
  // A "Resets in 8m" that keeps ticking as the detail.
  resets?: boolean;
  action?: ChipAction;
};

export type WaitInput = {
  kind: WaitKind;
  phase: WaitPhase;
  // "Dependabot" or "Renovate", for the bot kinds.
  bot?: string;
  // The bot reacted to the command comment.
  acknowledged?: boolean;
  // How the request reached the bot: a command comment or the rebase label.
  trigger?: 'comment' | 'label';
  // How long since the last change the page saw.
  sinceChangeMs: number;
};

const SUBJECT: Record<WaitKind, (bot: string) => string> = {
  'bot-rebase': (bot) => `The ${bot} rebase`,
  'bot-recreate': (bot) => `The ${bot} recreate`,
  'update-branch': () => 'The branch update',
  merge: () => 'The merge',
  close: () => 'The close',
  reopen: () => 'The reopen',
  'enable-auto-merge': () => 'Arming auto-merge',
  'cancel-auto-merge': () => 'Cancelling auto-merge',
  'cancel-bot-rebase': (bot) => `Cancelling the ${bot} rebase`,
};

// What both Still waiting chips say: the waitChip stall and the unknown merge
// status that has run on. One place, so the wording can't drift.
export const STILL_WAITING = {
  state: 'stalled',
  icon: 'retry',
  label: 'Still waiting',
  detail: 'Over 2 min',
} as const;

function stalled(input: WaitInput): Chip {
  const subject = SUBJECT[input.kind](input.bot ?? 'bot');
  return {
    ...STILL_WAITING,
    tooltip: `${subject} has had no change for over two minutes. Check again reads this row from the forge now.`,
    showAgo: false,
    countdown: false,
    action: 'check-again',
  };
}

export function waitChip(input: WaitInput): Chip {
  if (input.sinceChangeMs >= STILL_WAITING_MS) return stalled(input);
  const bot = input.bot ?? 'The bot';
  const base = { state: 'waiting', icon: 'spinner' } as const;
  switch (input.kind) {
    case 'bot-rebase':
    case 'bot-recreate': {
      const noun = input.kind === 'bot-rebase' ? 'rebase' : 'recreate';
      if (input.phase === 'rebasing')
        return {
          ...base,
          label: 'Rebasing',
          detail: bot,
          tooltip: `${bot} picked this up and pushed it. This clears when CI restarts.`,
          showAgo: true,
          countdown: false,
        };
      const how = input.trigger === 'label' ? ' The rebase label is set.' : '';
      return {
        ...base,
        label:
          input.kind === 'bot-rebase'
            ? 'Rebase requested'
            : 'Recreate requested',
        detail: input.acknowledged ? `${bot} got it` : bot,
        tooltip: input.acknowledged
          ? `${bot} has seen your ${noun} command and hasn't pushed yet. No need to ask again.`
          : `${bot} acts on its own schedule, usually within a few minutes.${how} No need to ask again.`,
        showAgo: true,
        countdown: false,
      };
    }
    case 'update-branch':
      return {
        ...base,
        label: 'Updating branch',
        detail: '',
        tooltip:
          'The forge is bringing the branch up to date. The row changes at the next refresh.',
        showAgo: false,
        countdown: true,
      };
    case 'merge':
      return {
        ...base,
        label: 'Merging',
        detail: 'With the forge',
        tooltip:
          'The merge request is with the forge. The row leaves the list once it shows as merged.',
        showAgo: false,
        countdown: false,
      };
    case 'close':
      return {
        ...base,
        label: 'Closing',
        detail: 'With the forge',
        tooltip:
          'The close request is with the forge. The row leaves the list once it shows as closed.',
        showAgo: false,
        countdown: false,
      };
    case 'reopen':
      return {
        ...base,
        label: 'Reopening',
        detail: 'With the forge',
        tooltip:
          'The reopen request is with the forge. The row returns to the list once it shows as open.',
        showAgo: false,
        countdown: false,
      };
    case 'enable-auto-merge':
      return {
        ...base,
        label: 'Arming',
        detail: 'Auto-merge',
        tooltip:
          'Forge Dashboard is turning auto-merge on for this pull request.',
        showAgo: false,
        countdown: false,
      };
    case 'cancel-auto-merge':
      return {
        ...base,
        label: 'Cancelling',
        detail: 'Auto-merge',
        tooltip:
          'Forge Dashboard is turning auto-merge off for this pull request.',
        showAgo: false,
        countdown: false,
      };
    case 'cancel-bot-rebase':
      return {
        ...base,
        label: 'Cancelling',
        detail: `${input.bot ?? 'Bot'} rebase`,
        tooltip: 'Forge Dashboard is withdrawing the rebase request.',
        showAgo: false,
        countdown: false,
      };
  }
}

// A wait that ended well: `message` is the sentence the toast carries, such
// as "Branch updated.".
export function settledChip(message: string): Chip {
  return {
    state: 'settled',
    icon: 'check',
    label: 'Settled',
    detail: message.replace(/\.$/, ''),
    tooltip: message,
    showAgo: false,
    countdown: false,
  };
}

// An action queued for a rate limit's reset (#756): `time` is the reset as
// HH:MM, `at` the same with its date and zone for the hint, `verb` what will
// run ("update" or "rebase").
export function queuedChip(input: {
  time: string;
  at: string;
  verb: string;
}): Chip {
  return {
    state: 'waiting',
    icon: 'hourglass',
    label: `Queued · ${input.time}`,
    detail: '',
    tooltip: `The forge's rate limit resets at ${input.at}. Forge Dashboard runs the ${input.verb} then, if it still applies.`,
    showAgo: false,
    countdown: false,
    resets: true,
    action: 'cancel',
  };
}

// The review decisions the API documents (ReviewState.decision in
// api/openapi.yaml; a test keeps the two in step). A decision the page doesn't
// know reads as no reason.
export const REVIEW_DECISIONS = [
  'approved',
  'changes_requested',
  'review_required',
  'none',
] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

export function reviewDecisionOf(value?: string): ReviewDecision | undefined {
  return REVIEW_DECISIONS.find((decision) => decision === value);
}

export type AutoMergeInput = {
  state: 'waiting' | 'stopped';
  code?: string;
  // The server's own sentence, kept as the tooltip with the forge's label in.
  message: string;
  draft: boolean;
  // Who merges an armed pull request that has nothing left to wait for.
  forge: string;
  // Who holds a Forgejo auto-merge, as the server says. Omitted is unknown:
  // never guessed from other fields (#1596).
  heldBy?: 'dashboard' | 'forge';
  // Who manages auto-merge on this pull request; omitted is unknown.
  manager?: 'dashboard' | 'forge';
  // What the row already knows about why the forge won't merge a green pull
  // request yet. Read only where the server's code names nothing (#4434).
  holds?: {
    review?: ReviewDecision;
    pendingChecks?: readonly string[];
  };
};

// The server's auto-merge sentence with the forge named from its label. The
// server says "the forge" and sends no forge name (#4072); the page owns the
// word, as it does for the chip's own detail line.
export function autoMergeWording(message: string, forge: string): string {
  const label = forgeLabelOf(forge);
  return message.replace(/\bthe forge\b/i, () => label);
}

// The chip for an armed auto-merge. A waiting one carries on by itself. A
// stopped one needs a person, so it is no wait: it says so in its label, with
// an alert icon, and offers no button of its own (the row's Cancel
// auto-merge is where it was). The server's whole sentence is the tooltip and
// the accessible description, so a long refusal is never cut (#4601).
export function autoMergeChip(input: AutoMergeInput): Chip | null {
  // A status the page doesn't know draws nothing here, as before: the row
  // falls back to its other chips.
  if (input.state !== 'waiting' && input.state !== 'stopped') return null;
  if (input.state === 'stopped')
    return {
      state: 'stopped',
      icon: 'alert',
      label: 'Auto-merge stopped',
      detail: '',
      tooltip: autoMergeWording(input.message, input.forge),
      showAgo: false,
      countdown: false,
    };
  const words = (label: string, detail: string) => ({
    state: 'waiting' as const,
    icon: 'hourglass' as const,
    label,
    detail,
    tooltip: autoMergeWording(input.message, input.forge),
    showAgo: false,
    countdown: false,
    action: 'disarm' as const,
  });
  switch (input.code) {
    case 'checks_pending':
      // One short line: the second sentence repeated the label and the
      // Running pill (#4663).
      return words('Waiting for CI', '');
    case 'stacked':
      return words('Waiting for parent', 'Merges after its parent');
    case 'behind':
      return words('Waiting for update', 'The branch must be up to date');
    case 'rate_limited':
      return words('Rate limited', 'Retries after the reset');
    case '':
    case undefined:
      // Forgejo's intent is held here and acted on at the next refresh;
      // A forge that holds its own auto-merge merges as soon as it can (#1505).
      // One that never described itself keeps the safe wording below.
      if (input.manager === 'forge')
        return words(
          'Merging',
          `${forgeLabelOf(input.forge)} merges it as soon as it can`,
        );
      // Only a merge the server says Forgejo holds is merged by Forgejo;
      // unknown keeps the safe, historic wording (#1596).
      return input.heldBy === 'forge'
        ? words(
            'Merging',
            `${forgeLabelOf(input.forge)} merges it when checks pass`,
          )
        : words('Merging next', 'On the next refresh');
    default:
      return input.draft
        ? words('Waiting for ready', 'Merges once marked ready')
        : heldWords(input, words);
  }
}

// The catch-all wait on a green pull request: names what the forge holds it
// for when the row knows (#4434), and says plainly when it doesn't. The tooltip
// keeps the server's sentence and adds the reason to it.
function heldWords(
  input: AutoMergeInput,
  words: (label: string, detail: string) => Chip,
): Chip {
  const forge = forgeLabelOf(input.forge);
  const named = (label: string, detail: string, reason: string): Chip => ({
    ...words(label, detail),
    tooltip: `${autoMergeWording(input.message, input.forge)} ${reason}`,
  });
  const checks = input.holds?.pendingChecks ?? [];
  const review = input.holds?.review;
  switch (review) {
    case 'review_required':
      return named(
        'Waiting for review',
        'A review is required',
        `${forge} requires a review before it merges.`,
      );
    case 'changes_requested':
      return named(
        'Changes requested',
        'Needs a new review',
        `A reviewer asked for changes. ${forge} merges it after a new review.`,
      );
    case 'approved':
    case 'none':
    case undefined:
      break;
    default:
      // A new decision in REVIEW_DECISIONS is a compile error until it is
      // handled here.
      return review satisfies never;
  }
  if (checks.length > 0)
    return named(
      checks.length === 1 ? 'Waiting for check' : 'Waiting for checks',
      joinNames(checks),
      `${forge} requires ${joinNames(checks)} to report before it merges.`,
    );
  if (input.code === 'blocked_by_protection')
    return named(
      'Waiting for rule',
      'A branch rule holds it',
      `A branch rule on the base branch stops ${forge} merging it yet.`,
    );
  return named(
    'Waiting for forge',
    'The forge gave no reason',
    `${forge} gave no reason. Open the pull request there to see what it needs.`,
  );
}

// An armed row draws one short word, so the pills beside the chip never shrink
// (#4971). The chip's whole wording is the tooltip here, and the details
// dialog prints it.
export function armedRowChip(chip: Chip): Chip {
  let label: string = ARMED_WORD;
  if (chip.state === 'stopped') label = 'Stopped';
  else if (chip.label.startsWith('Merging')) label = 'Merging';
  return { ...chip, label, detail: '', tooltip: armedTooltip(chip) };
}

// Whether the row still draws an armed auto-merge's chip (#5886). The pressed
// Auto-merge toggle already says "on", and the CI pill says what it waits
// for, so a plain wait draws nothing: its words are the toggle's tooltip and
// the pop-up. What the toggle cannot show stays: a stopped auto-merge needs a
// person, a merge under way is no wait, and the chip that is also the Update
// branch button (`swaps`) is the row's only way to that action until it has a
// slot of its own.
export function armedChipOnRow(chip: Chip, swaps: boolean): boolean {
  return swaps || armedRowChip(chip).label !== ARMED_WORD;
}

// A stopped auto-merge's sentence opens with the label itself, so it is not
// led by it a second time.
function armedTooltip(chip: Chip): string {
  const detail = chip.detail ? sentence(chip.detail) : '';
  if (chip.tooltip.startsWith(chip.label))
    return [chip.tooltip, detail].filter(Boolean).join(' ');
  const lead = detail ? `${chip.label}: ${detail}` : `${chip.label}.`;
  return `${lead} ${chip.tooltip}`;
}

// The chip's wording as the details dialog lists it: its label, its detail
// when it has one, and the longer sentence.
export function armedDetails(chip: Chip): string[] {
  return [
    chip.label,
    ...(chip.detail ? [sentence(chip.detail)] : []),
    chip.tooltip,
  ];
}

const sentence = (words: string) =>
  /[.!?…]$/.test(words) ? words : `${words}.`;

// ---- the chip that stands in for Merge while a row only waits ----
// A pull request that waits on CI running, on Forgejo checking for conflicts,
// or on a refresh of CI results has nothing for a person to merge yet. Except
// on CI (mergeWaitOnRow), the row draws a one-line chip. The chip reports
// status only: the button, Enable auto-merge or Cancel auto-merge, is the
// row's action (#5064).
// The longer explanation is the chip's tooltip and accessible description
// (#4663, which replaced #4531's bare "Merge after CI" text).
//
// A status the forge hasn't reported (#4666) is the same wait. Past
// STILL_WAITING_MS it turns into 'status-unknown-late': a forge that keeps
// answering unknown (a release pull request with no checks, say) shouldn't
// look like it is about to answer.
export type MergeWait =
  | 'ci'
  | 'conflict-check'
  | 'refresh'
  | 'status-unknown'
  | 'status-unknown-late';

// canArm is whether the row draws an Enable auto-merge button: the server may not
// offer it, or the forge may be locked or rate limited. The tooltip only
// suggests turning it on when there is a button to do it with.
export function mergeWaitChip(
  wait: MergeWait,
  armed = false,
  canArm = true,
  pendingChecks: readonly string[] = [],
): Chip {
  const orArm = canArm ? ', or use Enable auto-merge to merge it then' : '';
  const words = (label: string, tooltip: string): Chip => ({
    state: 'waiting',
    icon: 'hourglass',
    label,
    detail: '',
    tooltip,
    showAgo: false,
    countdown: false,
    action: armed ? 'disarm' : 'arm',
  });
  switch (wait) {
    case 'ci':
      return words(
        'Waiting for CI',
        `CI is still running. Merge unlocks when it passes${orArm}.`,
      );
    case 'conflict-check':
      return words(
        'Checking for conflicts',
        `The forge is still working out whether it merges cleanly. Merge unlocks when it knows${orArm}.`,
      );
    case 'status-unknown':
      return words(
        'Status unknown',
        `The forge hasn't said yet whether it merges cleanly. Merge unlocks once it does${orArm}.`,
      );
    case 'status-unknown-late':
      return {
        ...words(
          STILL_WAITING.label,
          `The forge still hasn't said whether it merges cleanly. Open the pull request on the forge to see why${canArm ? ', or use Enable auto-merge to merge it once it does' : ''}.`,
        ),
        ...STILL_WAITING,
      };
    case 'refresh':
      return words(
        'Waiting for the forge',
        pendingChecks.length > 0
          ? `The forge is waiting on ${joinNames(pendingChecks)}, ${pendingChecks.length === 1 ? 'a check' : 'checks'} the pipeline doesn't list. Merge unlocks when ${pendingChecks.length === 1 ? 'it reports' : 'they report'}.`
          : "Updating from the latest CI results. Still locked after a refresh? The forge counts a check the pipeline doesn't list. Open the pull request on the forge to see it.",
      );
  }
}

// Whether the row draws a chip for this wait (#5886). The CI pill already says
// Running or Queued, so "Waiting for CI" is not said a second time. The other
// waits are about the forge, which no pill shows.
export function mergeWaitOnRow(wait: MergeWait): boolean {
  return wait !== 'ci';
}

// "a", "a and b", "a, b and c": the names the server sent, in its order.
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// Said once, politely, when the wait ends on the row the person is on.
export const MERGE_AVAILABLE = 'Merge is available.';

// ---- what a screen reader hears, once per change ----
export function requestedAnnouncement(kind: WaitKind, bot?: string): string {
  switch (kind) {
    case 'bot-rebase':
      return `${bot} rebase requested.`;
    case 'bot-recreate':
      return `${bot} recreate requested.`;
    case 'update-branch':
      return 'Branch update requested.';
    case 'merge':
      return 'Merging…';
    case 'close':
      return 'Closing…';
    case 'reopen':
      return 'Reopening…';
    case 'enable-auto-merge':
      return 'Enabling auto-merge…';
    case 'cancel-auto-merge':
      return 'Cancelling auto-merge…';
    case 'cancel-bot-rebase':
      return `Cancelling the ${bot ?? 'bot'} rebase…`;
  }
}

export function stalledAnnouncement(kind: WaitKind, bot?: string): string {
  return `Still waiting. ${SUBJECT[kind](bot ?? 'bot')} has had no change for two minutes. Check again is on the row.`;
}

// ---- drawing ----
const SVG_NS = 'http://www.w3.org/2000/svg';

const ICON_PATHS: Record<ChipIcon, string[]> = {
  spinner: ['M21 12a9 9 0 1 1-6.2-8.55'],
  hourglass: ['M6 2h12', 'M6 22h12', 'M7 2v4l5 6-5 6v4', 'M17 2v4l-5 6 5 6v4'],
  check: ['M20 6 9 17l-5-5'],
  alert: ['M12 3 2 20h20z', 'M12 10v4', 'M12 17h.01'],
  retry: ['M21 12a9 9 0 1 1-3-6.7', 'M21 3v6h-6'],
};

function icon(kind: ChipIcon): SVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', `wait-chip-icon wait-chip-${kind}`);
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.4');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of ICON_PATHS[kind]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}

function span(className: string, text = ''): HTMLElement {
  const e = document.createElement('span');
  e.className = className;
  if (text) e.textContent = text;
  return e;
}

export type ChipDrawing = {
  // Where the chip comes from, so one source can replace its own chip.
  source: 'feedback' | 'auto-merge' | 'queued';
  // Names the chip for a screen reader: the pull request it is on.
  subject: string;
  // The button the chip offers, already wired. Only passed where the chip's
  // `action` says one exists.
  button?: HTMLElement;
  // The ticking parts, owned by the caller so one timer keeps them current.
  ago?: HTMLElement;
  countdown?: HTMLElement;
  resets?: HTMLElement;
  // The id of the tooltip, when something else on the row is described by it.
  tipId?: string;
  // The chip's words become the Update branch control (#4942). The caller
  // owns the real button; this only asks it to run and reads how it stands.
  swap?: SwapDrawing;
};

export type SwapDrawing = {
  // Where the real Update branch button stands now.
  phase: () => SwapPhase;
  // Why it is locked, read when the swap shows.
  reason: () => string;
  // Runs Update branch. Returns once the request is made.
  run: () => void;
};

// The chip's label is the control (#4942): it shows the wait, and shows
// Update branch on mouse hover, keyboard focus or a first touch tap. Enter,
// Space and a screen reader's click run it at once (#4531). The Cancel button
// beside it is untouched. One accessible name, one status line per action.
function attachSwap(
  root: HTMLElement,
  text: HTMLElement,
  detail: HTMLElement,
  swap: SwapDrawing,
) {
  const labelEl = text.querySelector<HTMLElement>('.wait-chip-label');
  if (!labelEl) return;
  const waitWords = labelEl.textContent ?? '';
  const idleParts = Array.from(detail.childNodes);
  const idleDetail = detail.textContent ?? '';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'wait-chip-swap';
  // Sizers hold the widest label so the words swap without moving anything.
  const sizers = [ARMED_WORD, 'Update branch', 'Updating branch…'].map((w) =>
    span('wait-chip-sizer', w),
  );
  labelEl.replaceWith(button);
  for (const s of sizers) button.appendChild(s);
  button.appendChild(labelEl);
  const reasonId = `${root.id || `wait-chip-swap-${chipCounter++}`}-reason`;
  const reason = span('sr-only');
  reason.id = reasonId;
  const status = span('sr-only');
  status.setAttribute('role', 'status');
  root.appendChild(reason);
  root.appendChild(status);
  // The reason first, then the tooltip, which says what the wait is (#4971).
  button.setAttribute(
    'aria-describedby',
    `${reasonId} ${root.getAttribute('aria-describedby')}`,
  );

  let hovered = false;
  let focused = false;
  let tapped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const render = () => {
    const phase = swap.phase();
    const revealed = hovered || focused || tapped;
    labelEl.textContent = swapLabel({
      revealed: revealed && phase !== 'locked',
      inFlight: phase === 'inflight',
    });
    if (phase === 'locked' && revealed) labelEl.textContent = 'Update branch';
    const why = phase === 'locked' ? swap.reason() : '';
    // A chip with no second line stays one line: a line that appeared on
    // hover would resize the status column and squeeze the title (#4795). A
    // locked reason is then the button's title and its description.
    const line =
      idleDetail === '' && phase !== 'inflight'
        ? idleDetail
        : swapDetail({ phase, revealed, idleDetail, reason: why });
    if (phase === 'locked') button.title = why;
    else button.removeAttribute('title');
    if (line === idleDetail) detail.replaceChildren(...idleParts);
    else detail.textContent = line;
    button.setAttribute('aria-label', swapName(phase));
    button.setAttribute('aria-disabled', String(phase !== 'idle'));
    if (phase === 'inflight') button.setAttribute('aria-busy', 'true');
    else button.removeAttribute('aria-busy');
    reason.textContent = `${waitWords}.${phase === 'locked' ? ` Update branch is locked. ${why}` : ''}`;
    root.dataset.swap = revealed && phase === 'idle' ? 'revealed' : phase;
  };
  const say = (words: string) => {
    status.textContent = words;
  };

  button.addEventListener('pointerenter', (e) => {
    if (e.pointerType !== 'mouse') return;
    hovered = true;
    render();
  });
  button.addEventListener('pointerleave', () => {
    hovered = false;
    render();
  });
  button.addEventListener('focus', () => {
    focused = button.matches(':focus-visible');
    render();
  });
  button.addEventListener('blur', () => {
    focused = false;
    tapped = false;
    clearTimeout(timer);
    render();
  });
  // A tap reveal gives itself up after a few seconds, so a chip left alone on
  // a phone goes back to the wait. A chip the row has since redrawn is gone
  // from the page; its timer does nothing.
  const holdReveal = () => {
    tapped = true;
    clearTimeout(timer);
    timer = setTimeout(() => {
      tapped = false;
      if (root.isConnected) render();
    }, 5000);
  };
  button.addEventListener('click', (event) => {
    const phase = swap.phase();
    if (phase === 'inflight') return;
    // A row rebuilt under a resting mouse never saw pointerenter, so ask the
    // page: a click on a chip the pointer is already over is not a first tap.
    // Mouse only: a touch can leave :hover stuck, and its first tap must reveal.
    if (
      (event as PointerEvent).pointerType === 'mouse' &&
      button.matches(':hover')
    )
      hovered = true;
    const outcome = tapOutcome({
      revealed: hovered || focused || tapped,
      detail: event.detail,
      locked: phase === 'locked',
    });
    if (outcome === 'reveal') {
      holdReveal();
      say('Update branch is ready. Activate again to run it.');
    } else if (outcome === 'explain') {
      holdReveal();
      say(`Update branch is locked. ${swap.reason()}`);
    } else {
      tapped = false;
      clearTimeout(timer);
      swap.run();
      say('Updating branch.');
    }
    // Read again: running it makes the real button pending at once, so a
    // second activation lands on a chip that already says it is updating.
    render();
  });
  render();
  // A row rebuilt under a resting mouse never saw pointerenter. Once the chip
  // is on the page, ask it, so the label says what a click will do. A touch
  // screen has no hover to seed.
  requestAnimationFrame(() => {
    if (
      !root.isConnected ||
      hovered ||
      !matchMedia('(hover: hover) and (pointer: fine)').matches ||
      !button.matches(':hover')
    )
      return;
    hovered = true;
    render();
  });
}

let chipCounter = 0;

export function buildWaitChip(chip: Chip, drawing: ChipDrawing): HTMLElement {
  const root = document.createElement('div');
  root.className = 'wait-chip';
  root.dataset.state = chip.state;
  root.dataset.source = drawing.source;
  // Focusable so the tooltip opens from the keyboard, as it does on hover.
  root.tabIndex = 0;
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', `${chip.label}, ${drawing.subject}`);
  const tipId = drawing.tipId ?? `wait-chip-tip-${chipCounter++}`;
  root.setAttribute('aria-describedby', tipId);

  root.appendChild(icon(chip.icon));

  const text = span('wait-chip-text');
  text.appendChild(span('wait-chip-label', chip.label));
  const detail = span('wait-chip-detail');
  const parts: (string | HTMLElement)[] = [];
  if (chip.detail) parts.push(chip.detail);
  if (chip.showAgo && drawing.ago) parts.push(drawing.ago);
  if (chip.countdown && drawing.countdown) parts.push(drawing.countdown);
  if (chip.resets && drawing.resets) parts.push(drawing.resets);
  parts.forEach((part, i) => {
    if (i > 0) detail.appendChild(document.createTextNode(' · '));
    detail.appendChild(
      typeof part === 'string' ? document.createTextNode(part) : part,
    );
  });
  text.appendChild(detail);
  root.appendChild(text);

  if (drawing.swap) attachSwap(root, text, detail, drawing.swap);

  if (drawing.button) root.appendChild(drawing.button);

  const tip = span('wait-chip-tip', chip.tooltip);
  tip.id = tipId;
  tip.setAttribute('role', 'tooltip');
  root.appendChild(tip);
  tipDismiss(root);
  return root;
}
