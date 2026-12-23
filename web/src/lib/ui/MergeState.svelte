<!--
@component
A pull request's merge state: the pill, the files a conflict is in, or both.
Plain badges, not buttons like the CI pill: there's no filter for these, just a
fact about the pull request. While the forge can't be asked, the pill is marked
as an earlier answer, with the reason as its tooltip and, after the label, as
text for a screen reader. mergeParts() says what to draw.
-->
<script lang="ts">
  import UpdateBranchButton from "./UpdateBranchButton.svelte";
  import type { MergeParts } from "./merge-state.js";

  let { merge }: { merge: MergeParts } = $props();
</script>

<!-- No whitespace between the nodes. -->
{#snippet pill()}{#if merge.pill}<span
      class={`merge-pill ${merge.pill.status}`}
      data-claim={merge.pill.earlier ? "carried_over" : undefined}
      title={merge.pill.earlier ||
        (merge.pill.status === "behind" ? merge.pill.label : undefined)}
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

{#snippet update()}{#if merge.update}<UpdateBranchButton
      offer={merge.update}
      beside
    />{/if}{/snippet}

{#if merge.update && merge.where}<span class="merge-state">
    <span class="behind-widget">
      {@render pill()}{@render update()}
    </span>{@render where()}{@render hidden()}
  </span>{:else if merge.update}<span class="merge-state behind-widget">
    {@render pill()}{@render update()}{@render hidden()}
  </span>{:else if merge.pill && merge.where}<span class="merge-state">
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

  /* The Behind chip and its Update button (#7280): one filled capsule split
     by a divider, the chip plain status and the button the fix. A 44px target
     on a phone. */
  :global(.behind-widget) {
    flex-wrap: nowrap;
    gap: 0;
    align-items: stretch;
    background: var(--warning-bg);
    border-radius: 999px;
    /* Not clipped: a locked Update's reason opens from its info button and
       reaches past the capsule. */
    max-width: 100%;
  }

  /* A long base branch name makes the pair wider than the card: the label
     gives up its tail with an ellipsis (the full words are the title and the
     hidden text) and the button keeps its width (#8383). */
  :global(.behind-widget .merge-pill) {
    background: transparent;
    min-width: 0;
  }

  :global(.merge-pill .merge-label) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  :global(.row-action.behind-update) {
    background: transparent;
    color: var(--warning);
    border: 0;
    border-left: 1px solid color-mix(in srgb, var(--warning) 40%, transparent);
    border-radius: 0 999px 999px 0;
    gap: 4px;
    flex-shrink: 0;
    white-space: nowrap;
    min-height: 30px;
    padding-inline: 10px;
    font-size: 0.71875rem;
    font-weight: 500;
  }

  /* A faint wash of its own colour (#8251), kept while the button is locked:
     the capsule is the Behind chip's, so there is no fill to darken. */
  :global(
    .row-action.behind-update:not(
        .row-action-locked .row-action:not([aria-disabled])
      ):hover
  ) {
    background: color-mix(in srgb, var(--warning) 6%, transparent);
  }

  @media (prefers-reduced-motion: no-preference) {
    :global(
      .row-action.behind-update:not(
          .row-action-locked .row-action:not([aria-disabled])
        ):hover
    ) {
      transition: background-color 120ms ease-out;
    }
  }

  @media (width <= 760px) {
    :global(.row-action.behind-update) {
      min-height: 44px;
    }
  }

  /* Stopped (#6482) is a state that needs a person, in the pair Blocked uses. */
  :global(.merge-pill.stopped),
  :global(.merge-pill.behind),
  :global(.merge-pill.blocked) {
    background: var(--warning-bg);
    color: var(--warning);
  }

  :global(.merge-pill.stopped .dot),
  :global(.merge-pill.behind .dot),
  :global(.merge-pill.blocked .dot) {
    background: var(--warning);
  }
</style>
