// The Copy button beside a failed action (#1323), shared by the row's failure
// line, its toast and the pipeline panel's rerun failure.

import type { FailureDetails } from './feedback';

// How long the button says Copied before it says Copy again.
const COPIED_MS = 2000;

// Copy for a failed action (#1323): the server's whole answer as JSON, which
// the row never shows. Where the clipboard is unavailable (an insecure
// context, a refused permission) the same text is shown in a box to select,
// instead of the button failing without a word.
export function copyButton(
  details: FailureDetails,
  className: string,
): HTMLElement {
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = className;
  // The accessible name keeps the visible word first (WCAG 2.5.3, #4122), so
  // it says Copied while the button does and returns with it.
  const label = (copied: boolean) => {
    copy.textContent = copied ? 'Copied' : 'Copy error';
    copy.setAttribute('aria-label', copied ? 'Copied error' : 'Copy error');
  };
  label(false);
  const status = statusRegion();
  copy.addEventListener('click', () => {
    const text = JSON.stringify(details, null, 2);
    // Cleared first, so a second press is announced again.
    status.textContent = '';
    const done = () => {
      status.textContent = COPIED_SENTENCE;
      label(true);
      window.setTimeout(() => {
        if (copy.isConnected) label(false);
      }, COPIED_MS);
    };
    const fallback = () => {
      status.textContent = FALLBACK_SENTENCE;
      showDetails(copy, text);
    };
    try {
      navigator.clipboard.writeText(text).then(done, fallback);
    } catch {
      fallback();
    }
  });
  return copy;
}

const COPIED_SENTENCE = 'Copied the error and the row state to the clipboard.';
const FALLBACK_SENTENCE =
  "Couldn't use the clipboard. The details are shown to select and copy.";

// The outcome in words, for a screen reader: the button only changes its own
// label, which a reader doesn't announce. One polite region for the page,
// made when the first button is, so it exists before its text changes.
function statusRegion(): { textContent: string | null } {
  let region = document.getElementById('copy-error-status');
  if (!region) {
    region = document.createElement('div');
    region.id = 'copy-error-status';
    region.className = 'sr-only';
    region.setAttribute('role', 'status');
    document.body.appendChild(region);
  }
  return region;
}

// The details in a read-only box right after the line or toast the button is
// in, selected so a keyboard or a long press can copy them.
function showDetails(copy: HTMLElement, text: string) {
  const host = copy.closest(
    '.row-feedback-line, .feedback-toast, .pipeline-rerun-failure',
  );
  if (!host) return;
  // In a toast or the pipeline panel the box goes inside (a list item may not
  // hold a stray sibling); on a row it follows the line.
  const inToast =
    host.classList.contains('feedback-toast') ||
    host.classList.contains('pipeline-rerun-failure');
  const container = inToast ? host : host.parentElement;
  let box = container?.querySelector<HTMLTextAreaElement>(
    ':scope > .feedback-details',
  );
  if (!box) {
    box = document.createElement('textarea');
    box.className = 'feedback-details';
    box.readOnly = true;
    box.rows = 8;
    box.setAttribute('aria-label', 'Error details');
    if (inToast) host.appendChild(box);
    else host.after(box);
  }
  box.value = text;
  box.focus();
  box.select();
}
