// What the issues board's hide-by-title rule does right now: the error when the
// pattern can't be used, else how many issues it hides on top of the other
// filters (#1593).
import * as Filters from '#lib/filters.js';

export function drawTitleRuleNotes(
  idPrefix: string,
  rule: string | undefined,
  hiddenByRule: () => number,
) {
  const field = document.getElementById(`${idPrefix}-hide-title-regex`);
  const errorEl = document.getElementById(`${idPrefix}-hide-title-regex-error`);
  const noteEl = document.getElementById(`${idPrefix}-hide-title-note`);
  if (!field || !errorEl || !noteEl) return;
  drawError(field, errorEl, Filters.compileTitleRule(rule).status);
  const hidden = hiddenByRule();
  noteEl.hidden = hidden === 0;
  noteEl.textContent = hidden === 0 ? '' : `${hidden} hidden by this pattern`;
}

const ERRORS: Partial<Record<string, string>> = {
  complex: 'That pattern is too complex to check safely. Try a simpler one.',
  invalid: "That pattern isn't valid.",
};

function drawError(field: HTMLElement, errorEl: HTMLElement, status: string) {
  const message = ERRORS[status] ?? '';
  errorEl.hidden = !message;
  errorEl.textContent = message;
  if (message) {
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', errorEl.id);
  } else {
    field.removeAttribute('aria-invalid');
    field.removeAttribute('aria-describedby');
  }
}
