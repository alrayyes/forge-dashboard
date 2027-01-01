// Restores the shared bar's controls to match the filters just loaded
// (#6977). Only meaningful once real items exist: repo, author and label are
// selects populated from what's on screen. Runs after the first item set: a
// later refresh must never repeat it, or it would stomp the title filter back
// to its lowercase canonical form over whatever case is being typed.

import type { SharedFilterState } from '#lib/data/shared-filter-state.js';
import { setOn } from '#lib/ui/toggle-state.js';
import { FILTER_CONTROLS } from './bar-dom.js';

type Control = HTMLInputElement | HTMLSelectElement;

function restore(control: Control, value: string | undefined) {
  if (control instanceof HTMLInputElement && control.type === 'radio') {
    control.checked = control.value === (value || '');
    return;
  }
  if (!value) return;
  if (control instanceof HTMLSelectElement) {
    const option = Array.from(control.options).find(
      (o) => o.value.toLowerCase() === value,
    );
    if (option) control.value = option.value;
  } else {
    control.value = value;
  }
}

function setValue(id: string, value: string | undefined) {
  const field = document.getElementById(id) as Control | null;
  if (field) field.value = value || '';
}

export function restoreSharedControls(sharedState: SharedFilterState) {
  for (const control of document.querySelectorAll<Control>(FILTER_CONTROLS))
    restore(control, sharedState.shared[control.dataset.col ?? '']);
  setValue('shared-group-select', sharedState.shared.groupBy);
  setValue('issue-hide-title-regex', sharedState.issue.hideTitleRegex);
  setOn(
    document.getElementById('issue-hide-dependency-dashboard'),
    sharedState.issue.hideDependencyDashboard === '1',
  );
  setValue('pr-sort-select', sharedState.view.sort);
}
