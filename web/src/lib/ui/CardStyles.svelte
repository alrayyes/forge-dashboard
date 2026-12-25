<!--
@component
The card, button, status line, list and empty-state rules that Settings and
Account share. They're global, and last only as long as a page that draws this.
-->
<svelte:head>
  <style>
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
      padding: 22px 22px 20px;
      margin-bottom: var(--card-gap);
    }
    .card h2 {
      font-size: 0.8125rem;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--ink-2);
      margin: 0 0 4px;
    }
    .card .hint {
      font-size: 0.78125rem;
      color: var(--ink-3);
      margin: 0 0 16px;
    }
    /* Nothing hangs below the last thing in a card (#1109). */
    .card > :last-child,
    .card .field:last-of-type,
    .card .field:last-of-type > :last-child {
      margin-bottom: 0;
    }
    .card .hint a {
      color: var(--accent);
    }
    .btn {
      font-family: inherit;
      font-size: 0.84375rem;
      font-weight: 500;
      padding: 10px 16px;
      border-radius: 8px;
      border: 1px solid transparent;
      cursor: pointer;
    }
    .btn-secondary {
      background: transparent;
      color: var(--ink);
      border-color: var(--border);
    }
    .btn-primary {
      background: var(--accent);
      color: var(--accent-ink);
    }
    .btn-primary:hover {
      filter: brightness(1.05);
    }
    .btn:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }
    .status {
      font-size: 0.78125rem;
      min-height: 1.4em;
    }
    /* The live region stays in the page for screen readers, but an empty one
       takes no room (#1109). */
    .status:empty {
      min-height: 0;
      margin: 0;
    }
    .status:not(:empty) {
      margin: 8px 0 0;
    }
    .status.error {
      color: var(--critical);
    }
    .status.ok {
      color: var(--good);
    }
    .entry-list {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .entry-list li {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 8px 0;
      gap: 8px;
      border-bottom: 1px solid var(--border);
      font-size: 0.84375rem;
    }
    .entry-list li > :first-child {
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .entry-list li:last-child {
      border-bottom: none;
    }
    .entry-list .btn-remove,
    .entry-list .btn-small,
    .rename-form .btn-small {
      font-family: inherit;
      font-size: 0.75rem;
      padding: 4px 10px;
      border-radius: 6px;
      border: 1px solid var(--border-strong);
      background: var(--surface-sunken);
      color: var(--ink);
      cursor: pointer;
    }
    .entry-list .btn-remove {
      flex-shrink: 0;
      white-space: nowrap;
    }
    .entry-list .btn-remove:hover,
    .entry-list .btn-small:hover {
      filter: brightness(1.05);
    }
    .entry-list .btn-remove[aria-disabled="true"] {
      opacity: 0.6;
      cursor: default;
      filter: none;
    }
    .empty-state {
      font-size: 0.78125rem;
      color: var(--ink-3);
      margin: 0;
      padding: 4px 0;
      text-align: left;
    }
    .entry-form {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 14px;
    }
    .card .entry-form input {
      flex: 1;
      min-width: 140px;
      font-family: inherit;
      font-size: 0.84375rem;
      padding: 9px 11px;
      border-radius: 8px;
      border: 1px solid var(--control-border);
      background: var(--surface-sunken);
      color: var(--ink);
    }
    .card .entry-form input[aria-invalid="true"] {
      border-color: var(--critical);
    }
    .api-token-meta {
      font-size: 0.75rem;
      color: var(--ink-3);
    }
    /* Why a control above is locked, read as part of the card, not as a hint. */
    .card .locked-reason {
      font-size: 0.78125rem;
      color: var(--ink);
      margin: 12px 0 0;
    }
  </style>
</svelte:head>
