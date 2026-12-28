<!--
@component
A pull request's merge state: the pill, the files a conflict is in, or both.
Plain badges, not buttons like the CI pill: there's no filter for these, just a
fact about the pull request. While the forge can't be asked, the pill is marked
as an earlier answer, with the reason as its tooltip and, after the label, as
text for a screen reader. mergeParts() says what to draw.
-->
<script lang="ts">
  import type { MergeParts } from "./merge-state.js";

  let { merge }: { merge: MergeParts } = $props();
</script>

<!-- No whitespace between the nodes. -->
{#snippet pill()}{#if merge.pill}<span
      class={`merge-pill ${merge.pill.status}`}
      data-claim={merge.pill.earlier ? "carried_over" : undefined}
      title={merge.pill.earlier || undefined}
    >
      <span class="dot"></span><span class="merge-label">
        {merge.pill.label}
      </span>{#if merge.pill.earlier}<span class="sr-only">
          {` ${merge.pill.earlier}`}
        </span>{/if}
    </span>{/if}{/snippet}

{#snippet where()}{#if merge.where}<span
      class="merge-where"
      id={merge.where.id}
    >
      {merge.where.text}
    </span>{/if}{/snippet}

{#snippet hidden()}{#if merge.hidden}<span class="sr-only" id={merge.hidden.id}>
      {merge.hidden.text}
    </span>{/if}{/snippet}

{#if merge.pill && merge.where}<span class="merge-state">
    {@render pill()}{@render where()}{@render hidden()}
  </span>{:else}{@render pill()}{@render where()}{@render hidden()}{/if}

<style>
  /* Plain :global(), with no :where() to scope by: the classes say exactly
     what these are, and the rules keep the specificity they had in
     /style.css. The one-line row's own rules for the pill stay there. */
  :global(.merge-pill) {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 0.71875rem;
    font-weight: 500;
    padding: 4px 9px;
    border-radius: 999px;
    white-space: nowrap;
  }

  :global(.merge-pill .dot) {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex: none;
  }

  :global(.merge-pill.conflicting) {
    background: var(--critical-bg);
    color: var(--critical);
  }

  :global(.merge-pill.conflicting .dot) {
    background: var(--critical);
  }

  :global(.merge-pill.checking) {
    background: var(--warning-bg);
    color: var(--warning);
  }

  :global(.merge-pill.checking .dot) {
    background: var(--warning);
  }

  /* Conflicting by the forge's flag alone: warning, not critical, since it may
     be a check that has not finished. Plain text beside its reason (#4531). */
  :global(.merge-pill.unconfirmed) {
    background: var(--warning-bg);
    color: var(--warning);
    /* The row no longer prints a status block beside it to stretch it (#3965). */
    min-height: 24px;
  }

  :global(.merge-pill.unconfirmed .dot) {
    background: var(--warning);
  }

  /* A pill with a note: the note takes the line below on a narrow screen. */
  :global(.merge-state) {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    max-width: 100%;
  }

  :global(.merge-where) {
    font-size: 0.75rem;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }

  :global(.merge-where[hidden]) {
    display: none;
  }

  /* Stopped (#6482) is a state that needs a person, in the pair Blocked uses. */
  :global(.merge-pill.stopped),
  :global(.merge-pill.blocked) {
    background: var(--warning-bg);
    color: var(--warning);
  }

  :global(.merge-pill.stopped .dot),
  :global(.merge-pill.blocked .dot) {
    background: var(--warning);
  }

  /* The pop-up's pill for a stop the forge refused outright (#8934). */
  :global(.merge-pill.stopped.error) {
    background: var(--critical-bg);
    color: var(--critical);
  }

  :global(.merge-pill.stopped.error .dot) {
    background: var(--critical);
  }
</style>
