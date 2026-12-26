<!--
@component
The 4px rail down a row's left edge, in the colour of the pill or chip that
says the row's state in words (#6930). The Pull requests rows and the Main
branches rows both draw it.

It is told nothing: it reads the pill and chips beside it, so it can't say
something they don't and follows them as they change. It is decoration, hidden
from a screen reader, and out of the flow, so it adds no height or width.

A `.row` needs `position: relative`, which the list's stylesheet gives it. A
`.mb-row` also hands over its own left border, drawn transparent, which the
rail lies on so it keeps the card's corners.
-->
<span class="state-rail" aria-hidden="true"></span>

<style>
  /* The rows are :where(), so every rule below weighs the same and the later
     one wins: CI state, then waiting for the forge, then a conflict. */
  :global(.state-rail) {
    position: absolute;
    inset: 0;
    border-left: 4px solid var(--neutral);
    pointer-events: none;
  }
  :global(.mb-row > .state-rail) {
    inset: -1px -1px -1px -4px;
    border-radius: inherit;
  }
  :global(
    :where(.row, .mb-row):where(:has(.ci-slot .ci-pill.success)) > .state-rail
  ) {
    border-left-color: var(--good);
  }
  :global(
    :where(.row, .mb-row):where(:has(.ci-slot .ci-pill.failure)) > .state-rail
  ) {
    border-left-color: var(--critical);
  }
  :global(
    :where(.row, .mb-row):where(
        :has(.ci-slot :is(.ci-pill.pending, .ci-pill.awaiting))
      )
      > .state-rail
  ) {
    border-left-color: var(--warning);
  }
  :global(
    :where(.row, .mb-row):where(:has(.ci-slot .ci-pill.queued)) > .state-rail
  ) {
    border-left-color: var(--queued);
  }
  /* A run with every check skipped passed nothing, and its pill is grey. */
  :global(
    :where(.row, .mb-row):where(:has(.ci-slot .ci-pill.all-skipped))
      > .state-rail
  ) {
    border-left-color: var(--neutral);
  }
  :global(
    .row:where(:has(.wait-chip[aria-label^="Waiting for the forge"]))
      > .state-rail
  ) {
    border-left-color: var(--neutral);
  }
  :global(.row:where(:has(.merge-pill.conflicting)) > .state-rail) {
    border-left-color: var(--critical);
  }
</style>
