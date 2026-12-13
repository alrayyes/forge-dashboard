// Keeps focus on the same footer control across a redraw, which makes the
// buttons new nodes (a new label, a refusal, the confirm step).

import type PullRequestDetailsDialog from '#lib/PullRequestDetailsDialog.svelte';

function focusedWithin(host: HTMLElement | undefined): HTMLElement | null {
  const active = document.activeElement;
  return host && active instanceof HTMLElement && host.contains(active)
    ? active
    : null;
}

function focusAction(
  dialog: PullRequestDetailsDialog,
  host: HTMLElement,
  was: { id: string; className: string; text: string | null; index: number },
) {
  const buttons = Array.from(host.querySelectorAll('button'));
  const back =
    (was.id ? buttons.find((b) => b.id === was.id) : undefined) ??
    buttons.find(
      (b) => b.className === was.className && b.textContent === was.text,
    ) ??
    buttons[Math.min(Math.max(was.index, 0), buttons.length - 1)];
  if (back) back.focus();
  else dialog.focusClose();
}

// Call before the redraw; what it returns puts focus back.
export function holdFooterFocus(dialog: PullRequestDetailsDialog): () => void {
  const host = dialog.actionsElement();
  const active = focusedWithin(host);
  const was = active && {
    id: active.id,
    className: active.className,
    text: active.textContent,
    index: Array.from(host?.querySelectorAll('button') ?? []).indexOf(
      active as HTMLButtonElement,
    ),
  };
  // The update option's controls are outside the actions: focus by id.
  const optionHost = dialog.optionElement();
  const optionId = focusedWithin(optionHost)?.id;
  return () => {
    if (optionId) {
      const back = optionHost?.querySelector<HTMLElement>(`[id="${optionId}"]`);
      (back ?? optionHost?.querySelector<HTMLElement>('input'))?.focus();
      return;
    }
    if (was && host) focusAction(dialog, host, was);
  };
}
