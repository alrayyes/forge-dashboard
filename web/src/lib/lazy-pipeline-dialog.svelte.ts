import { onMount, tick } from 'svelte';
import type { PipelineDialog } from './dialogs/index.js';

// Only the pages that list pull requests draw a checks pill, so they fetch the
// pipeline dialog once they're up, and Issues never does (#8706). Call it while
// the page initialises; it holds the component and the drawn dialog for it.
export function lazyPipelineDialog(wanted: () => boolean) {
  let view = $state.raw<typeof PipelineDialog>();
  let dialog = $state<PipelineDialog>();
  let loading: Promise<void> | undefined;
  let waiting: (() => void) | undefined;

  // Resolves once the page has drawn the dialog.
  function load() {
    loading ??= import('./dialogs/PipelineDialog.svelte')
      .then(({ default: component }) => {
        view = component;
        return tick();
      })
      .catch((error: unknown) => {
        // The next press tries again. Rethrown for the chunk-reload guard.
        loading = undefined;
        throw error;
      });
    return loading;
  }

  onMount(() => {
    if (wanted()) void load();
  });

  return {
    get view() {
      return view;
    },
    get dialog() {
      return dialog;
    },
    set dialog(drawn) {
      dialog = drawn;
    },
    // A press that beats the dialog waits for it, and only the last one
    // opens: each open names the row that rerun and cancel act on.
    async ready<A extends unknown[]>(open: (...args: A) => void, ...args: A) {
      if (dialog) return open(...args);
      waiting = () => open(...args);
      await load();
      const last = waiting;
      waiting = undefined;
      last?.();
    },
  };
}
