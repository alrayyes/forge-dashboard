<!--
@component
One bot update open in several repositories, shown as one group in the list: a
header saying what the members share, their worst CI state and one button for
the ones that can be merged, over the members' own rows (#6208). It borrows the
stack group's look, without the steps. The button only asks: it sends
`merge-same-title` up the page, which opens the confirmation.
-->
<script lang="ts" module>
  import type { SnapshotCi } from "#lib/effective-ci.js";
  import type { MergeOffer } from "#lib/offers.js";

  export type SameTitleMember = {
    item: SnapshotCi & {
      forge: string;
      repo: string;
      number: number;
      title: string;
    };
    row: { rowKey: string; mergeAction?: HTMLElement | MergeOffer | null };
  };
</script>

<script lang="ts" generics="M extends SameTitleMember">
  import type { Snippet } from "svelte";
  import InfoButton from "#lib/InfoButton.svelte";
  import { mergeBlocker, sameTitleSummary } from "#lib/same-title.js";
  import CiPill from "#lib/ui/CiPill.svelte";
  import { ciPillModel } from "#lib/ui/ci-pill-model.js";
  import { CI_LABELS, CI_SLOT_GLYPHS } from "./row-values.js";

  let { members, row }: { members: M[]; row: Snippet<[M]> } = $props();

  const id = $props.id();
  const summary = $derived(sameTitleSummary(members));
  const ci = $derived(
    ciPillModel({
      cls: summary.state,
      glyph: CI_SLOT_GLYPHS[summary.state] ?? "",
      word: CI_LABELS[summary.state] ?? summary.state,
    }),
  );
  const blockers = $derived(
    members.map(({ item, row: said }) => {
      const offer = said.mergeAction;
      const why = mergeBlocker(
        item,
        offer instanceof HTMLElement ? null : (offer ?? null),
      );
      return why ? `${item.repo} #${item.number}: ${why}` : null;
    }),
  );
  const ready = $derived(blockers.filter((why) => why === null).length);
  const leftOut = $derived(
    blockers.some((why) => why !== null)
      ? `Left out: ${blockers.filter((why) => why !== null).join("; ")}`
      : "",
  );

  function ask(event: MouseEvent) {
    if (ready === 0) return;
    (event.currentTarget as HTMLElement).dispatchEvent(
      new CustomEvent("merge-same-title", {
        bubbles: true,
        detail: { keys: members.map((member) => member.row.rowKey) },
      }),
    );
  }
</script>

<div class="stack-group same-title-group" role="group" aria-labelledby={id}>
  <div class="stack-head">
    <p class="stack-summary" {id}>
      <span class="same-title-tag">Same title</span>
      <b class="same-title-name">{members[0]?.item.title}</b>
      <span class="stack-facts">{summary.text}</span>
    </p>
    <CiPill model={ci} />
    <button
      type="button"
      class="merge-same-button"
      aria-disabled={ready === 0 ? "true" : undefined}
      aria-describedby={ready === 0 ? `${id}-why` : undefined}
      title={leftOut || undefined}
      onclick={ask}
    >
      Merge {ready}
    </button>
    {#if ready === 0}<span class="sr-only" id="{id}-why">{leftOut}</span>{/if}
    <InfoButton label="About this group" align="end">
      The same bot update is open in several repositories under the same title.
      Merge takes only the green ones you tick, one at a time.
    </InfoButton>
  </div>
  <ol class="stack-steps" aria-label="{members.length} pull requests">
    {#each members as member (member.row.rowKey)}
      <li class="stack-member">{@render row(member)}</li>
    {/each}
  </ol>
</div>

<style>
  /* The members differ only in their repository, so its name is never cut
     (#8935). */
  .same-title-group :global(.repo-name) {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .stack-summary {
    flex: 1 1 24rem;
    align-items: center;
    gap: 4px 8px;
  }
  .same-title-tag {
    padding: 1px 8px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--surface);
    font-size: 0.6875rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .same-title-name {
    color: var(--ink);
    font-size: 0.9375rem;
    overflow-wrap: anywhere;
  }
  .stack-facts {
    flex-basis: 100%;
  }
  .merge-same-button {
    min-height: 28px;
    padding: 4px 12px;
    border: 1px solid var(--accent);
    border-radius: 6px;
    background: var(--accent);
    color: var(--accent-ink);
    font: inherit;
    font-size: 0.75rem;
    font-weight: 600;
    cursor: pointer;
  }
  .merge-same-button[aria-disabled="true"] {
    background: var(--surface);
    border-color: var(--border);
    color: var(--ink-2);
    cursor: default;
  }
  @media (width <= 760px) {
    .stack-summary {
      flex-basis: 100%;
    }
    .merge-same-button {
      min-width: 44px;
      min-height: 44px;
    }
  }
</style>
