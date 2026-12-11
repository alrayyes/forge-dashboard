import axe from 'axe-core';

// axe's `color-contrast` rule comes back inapplicable for content inside an
// open modal <dialog>, so a plain `axe.run` passes a faint label (#6795). This
// helper is what every dialog component test uses to run axe instead.
//
// `clean` runs axe over the live page with the contrast rule off and keeps a
// copy of the dialog as it looks at that moment. `contrastClean` closes the
// dialog, draws each copy non-modal and runs only the contrast rule over it.
// A rule that checked no text can't pass: it throws. Call `contrastClean` last
// in a test, because it closes the dialog.

export const AXE_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
];

const describe = (v: { id: string; help: string }) => `${v.id}: ${v.help}`;

export function dialogAxe(getDialog: () => HTMLDialogElement) {
  let snapshots: HTMLDialogElement[] = [];

  return {
    // `tags` null runs every default rule, best practices included.
    async clean(
      context: Element = document.body,
      tags: string[] | null = AXE_TAGS,
    ): Promise<string[]> {
      const copy = getDialog().cloneNode(true) as HTMLDialogElement;
      copy.removeAttribute('id');
      copy.removeAttribute('data-testid');
      copy.setAttribute('open', '');
      // A non-modal dialog sits in the page's flow; pin it on screen.
      copy.style.position = 'fixed';
      copy.style.inset = '0';
      copy.style.zIndex = '2147483647';
      snapshots.push(copy);
      const result = await axe.run(context, {
        ...(tags ? { runOnly: tags } : {}),
        rules: { 'color-contrast': { enabled: false } },
      });
      return result.violations.map(describe);
    },

    async contrastClean(): Promise<string[]> {
      if (snapshots.length === 0) {
        throw new Error(
          'contrastClean: no snapshot was taken, call clean() first',
        );
      }
      getDialog().close();
      const found: string[] = [];
      for (const copy of snapshots) {
        document.body.appendChild(copy);
        try {
          const result = await axe.run(copy, {
            runOnly: { type: 'rule', values: ['color-contrast'] },
          });
          if (result.passes.length + result.violations.length === 0) {
            throw new Error('contrastClean: axe checked no text in the dialog');
          }
          found.push(...result.violations.map(describe));
        } finally {
          copy.remove();
        }
      }
      return found;
    },

    // Forget the copies, for an `afterEach`.
    reset() {
      snapshots = [];
    },
  };
}
