// The milestone pill drawn as plain DOM, for the Milestone filter's options,
// which the filter builds without Svelte. It is MilestoneChip's own markup and
// classes, so its CSS draws it, but a span and not a button: an option is
// already a control, and a button inside a label is nested interaction. The
// name, the fill's copy of it and the count are decoration; the option reads
// the progress once, from `milestoneOptionText`.

import { type MilestoneCounts, milestoneProgress } from './milestone-counts.js';

const SVG = 'http://www.w3.org/2000/svg';

function flag(): SVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', 'milestone-flag');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', 'M3.5 14V2.5M3.5 3h8.5l-2 3 2 3H3.5');
  svg.append(path);
  return svg;
}

function el(tag: 'span', className: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function milestonePillNode(
  title: string,
  counts: MilestoneCounts,
): HTMLElement {
  const progress = milestoneProgress(counts);
  const pill = el('span', 'milestone-pill');
  const chip = el(
    'span',
    progress.filled ? 'milestone-chip filled' : 'milestone-chip',
  );
  // The pill is no control here, whatever the chip's own style says.
  chip.style.cursor = 'inherit';
  if (progress.fill) chip.style.setProperty('--fill', progress.fill);
  chip.append(flag(), el('span', 'milestone-chip-name', title));
  if (progress.filled) {
    const clip = el('span', 'milestone-clip');
    clip.setAttribute('aria-hidden', 'true');
    clip.append(el('span', 'milestone-fill'));
    const over = el('span', 'milestone-over');
    over.setAttribute('aria-hidden', 'true');
    const copy = el('span', 'milestone-chip-name');
    copy.dataset.name = title;
    over.append(flag(), copy);
    chip.append(clip, over);
  }
  pill.append(chip);
  if (progress.count) {
    const count = el('span', 'milestone-count', progress.count);
    count.setAttribute('aria-hidden', 'true');
    pill.append(count);
  }
  return pill;
}

// What a screen reader gets for the option beyond the name: how much is closed.
export function milestoneOptionText(counts: MilestoneCounts): string {
  const { total, done } = milestoneProgress(counts);
  return total > 0 ? `${done} of ${total} closed` : '';
}
