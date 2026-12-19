// A hidden pull request drawn as the Pull requests page draws it (#6483): the
// same row component, from what our server holds for it. Nothing here asks a
// forge. The row has no pipeline to open, no linked-issue pills, attribute
// chips, status block or wait chip, and the only action is Restore, since each
// of those reads or offers something from the forge's live state. A hidden row
// is the stored one: it says what it said when it was hidden.
import { domSafeId, prKey } from './data/pull-key.js';
import type { HiddenPull } from './features/hidden-pulls/index.js';
import {
  CI_LABELS,
  CI_SLOT_GLYPHS,
  createRowCells,
  type PullPart,
  relativeTime,
  rowFields,
  SEGMENTED_CI,
} from './features/rows/index.js';
import { hiddenChip, nameOf } from './hidden-pull-requests.js';
import { createTitleHover } from './title-hover.js';
import { ciPillModel } from './ui/ci-pill-model.js';

type Act = {
  restore: (pr: HiddenPull) => void;
  open: (pr: HiddenPull, triggerId: string) => void;
};

const hiddenTriggerId = (pr: HiddenPull) =>
  `hidden-pr-${pr.forge}-${pr.repo}-${pr.number}`;

function restoreButton(pr: HiddenPull, press: () => void): HTMLElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'row-action hidden-prs-restore';
  button.textContent = 'Restore';
  button.setAttribute('aria-label', `Restore ${nameOf(pr)}`);
  button.addEventListener('click', press);
  return button;
}

const SVG = 'http://www.w3.org/2000/svg';

// The crossed-out eye, decorative: the chip's words carry the meaning.
function eyeOff(): SVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [name, value] of Object.entries({
    class: 'hidden-chip-icon',
    viewBox: '0 0 24 24',
    width: '12',
    height: '12',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  }))
    svg.setAttribute(name, value);
  for (const d of [
    'M9.9 4.2A10 10 0 0 1 12 4c6 0 10 8 10 8a17 17 0 0 1-3.2 4.1',
    'M6.6 6.6A17 17 0 0 0 2 12s4 8 10 8a10 10 0 0 0 5.4-1.6',
    'M14.1 14.1a3 3 0 1 1-4.2-4.2',
    'm2 2 20 20',
  ]) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

/**
 * The chip first on the label line, put in on each draw of the row: the eye,
 * "Hidden" and, for a timed hide, when it comes back (#7403).
 */
function say(titleCell: HTMLElement, pr: HiddenPull) {
  titleCell.querySelector(':scope > .hidden-chip')?.remove();
  const chip = document.createElement('span');
  chip.className = 'hidden-chip';
  chip.append(eyeOff(), hiddenChip(pr.hiddenUntil));
  const title = titleCell.querySelector(':scope > .title');
  if (title) title.after(chip);
  else titleCell.prepend(chip);
}

function hiddenParts(
  list: readonly HiddenPull[],
  act: Act,
): PullPart<unknown>[] {
  // A hidden row always names its forge: counting only the hidden rows would
  // drop it when they share one forge while the board shows two (#7403).
  const fields = { ...rowFields(list, {}), forge: true };
  return list.map((pr): PullPart<unknown> => {
    const key = prKey(pr);
    const status = pr.ci ?? 'none';
    const triggerId = hiddenTriggerId(pr);
    const item = {
      ...pr,
      labels: pr.labels ?? [],
      author: pr.author ?? '',
      createdAt: pr.createdAt ?? '',
      updatedAt: pr.updatedAt ?? '',
      url: pr.url ?? '',
    };
    return {
      kind: 'row',
      row: {
        rowKey: key,
        item,
        fields,
        logoUrl: undefined,
        triggerId,
        // Read only when the pointer rests on a title; the list gives the
        // row a prefetch that does nothing.
        detailsRef: {
          forge: pr.forge,
          repo: pr.repo,
          subject: 'pull-request',
          number: pr.number,
        },
        onOpen: (id: string) => act.open(pr, id),
        pills: [],
        onOpenLinked: () => {},
        release: false,
        armed: false,
        blockedReason: null,
        closeLock: null,
        queue: null,
        autoMerge: null,
        mergeAction: null,
        close: null,
        renovate: null,
        renovateFix: null,
        dependabot: null,
        dependabotFix: null,
        update: null,
        updateFix: null,
        chips: [],
        status: null,
        stack: null,
        ci: {
          model: ciPillModel({
            cls: status,
            glyph: CI_SLOT_GLYPHS[status] ?? '',
            word: CI_LABELS[status] || status,
            counts:
              SEGMENTED_CI.has(status) ||
              status === 'cancelled' ||
              (status as string) === 'unknown'
                ? pr.checks
                : undefined,
            reportsQueued: pr.queuedOnly === true,
          }),
          id: `hidden-pipeline-${domSafeId(key)}`,
          earlier: '',
          onopen: undefined,
        },
        merge: {
          status: pr.mergeStatus ?? 'unknown',
          ci: status,
          conflict: {},
          earlier: '',
        },
        review: {
          item,
          triggerId: `hidden-review-${domSafeId(key)}`,
          onOpen: (id: string) => act.open(pr, id),
        },
      },
      built: {
        wait: null,
        leading: [],
        actions: [restoreButton(pr, () => act.restore(pr))],
        fix: null,
      },
      drawn: ({ titleCell }) => say(titleCell, pr),
    } as PullPart<unknown>;
  });
}

/**
 * The list's own row stack on `host`, with a prefetch that does nothing, so
 * drawing it reaches no forge (#6483).
 */
export function createHiddenRows(host: HTMLElement) {
  const titleHover = createTitleHover();
  const cells = createRowCells({
    ago: relativeTime,
    titleHover,
    prefetch: { enter() {}, leave() {} },
  });
  const list = cells.pullList(host);
  return {
    draw: (
      pulls: readonly HiddenPull[],
      act: Act,
      layout: { oneLine: boolean; phone: boolean },
    ) => list.draw(hiddenParts(pulls, act), layout),
    destroy: () => {
      cells.destroy();
      titleHover.destroy();
    },
  };
}
