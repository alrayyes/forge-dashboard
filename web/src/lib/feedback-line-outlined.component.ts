import { afterEach, expect, test } from 'vitest';
import { createFeedbackStore } from './feedback.js';
import { mountFeedbackUI } from './feedback-ui.js';

// One solid accent control per row (#6851): the line a refused action leaves
// under a row has Retry, Open comment, Copy error and Dismiss, and none of
// them is solid. The row's own action stays the one that finishes the job.
// A browser test is the lowest layer: the fill comes from the cascade.

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

function failedRow() {
  const list = document.body.appendChild(document.createElement('div'));
  list.id = 'pr-rows';
  const row = list.appendChild(document.createElement('div'));
  row.className = 'row';
  row.innerHTML =
    '<button id="details-trigger-k" class="title">Title</button>' +
    '<div class="status-cell"><div class="wait-slot"></div></div>';
  const store = createFeedbackStore();
  const ui = mountFeedbackUI(store, { countdownText: () => '' });
  const ref = { key: 'k', repo: 'demo-owner/demo-repo', number: 1 };
  store.start({
    actionKey: 'merge k',
    ref,
    label: 'Merge',
    kind: 'merge',
    phase: 'working',
    inline: 'Merging',
    message: 'Merging',
    retry: () => {},
  });
  store.update('merge k', {
    phase: 'failed',
    inline: 'The forge refused',
    message: 'The forge refused',
    canRetry: true,
    commentUrl: 'https://example.test/comment',
    details: {
      status: 422,
      action: 'merge',
      forge: 'forgejo',
      repo: 'demo-owner/demo-repo',
      number: 1,
      at: '2026-12-19T00:00:00Z',
    },
  });
  ui.decorateRow(row, 'k');
  return row;
}

test.each(['light', 'dark'])(
  'the failure line has no solid accent button, %s',
  (scheme) => {
    document.documentElement.setAttribute('data-theme', scheme);
    const row = failedRow();
    const buttons = [
      ...row.querySelectorAll<HTMLElement>('.row-feedback-line .row-action'),
    ];
    expect(buttons.map((b) => b.textContent)).toEqual([
      'Retry',
      'Open comment',
      'Copy error',
      'Dismiss',
    ]);
    const probe = document.body.appendChild(document.createElement('span'));
    probe.style.color = 'var(--accent)';
    const accent = getComputedStyle(probe).color;
    for (const b of buttons) {
      const bg = getComputedStyle(b).backgroundColor;
      expect(bg, b.textContent ?? '').not.toBe(accent);
      expect(b.classList.contains('row-action-outlined')).toBe(true);
    }
  },
);
