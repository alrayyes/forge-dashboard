// The Copy beside the "filters were not saved" notice (#6937). It lives apart
// from persistence.ts, which the unit tests load without a Svelte compiler:
// persistence reaches this file only when a save is refused, and by then the
// page is running in a browser.

import { mount } from 'svelte';
import { filterSaveFailure } from '../../data/failure-facts.js';
import LoadFailureActions from '../../LoadFailureActions.svelte';

// Puts the Copy at the end of `note`. The facts are the route, the status (null
// for no answer) and the time, and nothing of what was being saved.
export function addCopy(
  note: HTMLElement,
  status: number | null,
  requestId?: string,
): void {
  mount(LoadFailureActions, {
    target: note,
    props: {
      failure: filterSaveFailure({ status, time: new Date(), requestId }),
      copyClass: 'error-banner-retry',
    },
  });
}
