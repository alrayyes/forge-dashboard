<!--
@component
The issue dialog's Sub-issues section: how far along they are, the open ones
as rows, and the finished ones behind a "Show N done" fold (#8047). Nothing is
drawn for an issue with none.
-->
<script lang="ts">
  import type { Schema } from "#lib/data/api.js";
  import DetailsSection from "./DetailsSection.svelte";
  import IssueLinkRow from "./IssueLinkRow.svelte";
  import { foldLabel, progressText, splitSubIssues } from "./sub-issues.js";

  let {
    progress,
    subIssues,
    forge,
    repo,
  }: {
    progress?: Schema<"SubIssueProgress">;
    subIssues: readonly Schema<"IssueLink">[];
    forge: string;
    repo: string;
  } = $props();

  let expanded = $state(false);
  const parts = $derived(splitSubIssues(subIssues));
  // Only the first few are listed, so the counts come from the forge's total.
  const counts = $derived(
    progress ?? { done: parts.done.length, total: subIssues.length },
  );
  const listedAll = $derived(counts.total <= subIssues.length);
</script>

{#if subIssues.length > 0}
  <DetailsSection heading="Sub-issues" section="sub-issues">
    <p class="progress">{progressText(counts)}</p>
    <div
      class="bar"
      role="progressbar"
      aria-label="Sub-issues done"
      aria-valuemin="0"
      aria-valuemax={counts.total}
      aria-valuenow={counts.done}
    >
      <span
        style:width="{counts.total ? (counts.done / counts.total) * 100 : 0}%"
      ></span>
    </div>
    <ul>
      {#each parts.open as link (link.repo + "#" + link.number)}
        <li><IssueLinkRow {link} {forge} {repo} showBlocked /></li>
      {/each}
    </ul>
    {#if parts.done.length > 0}
      <button
        type="button"
        class="fold"
        aria-expanded={expanded}
        onclick={() => (expanded = !expanded)}
      >
        {foldLabel(parts.done.length, expanded)}
      </button>
      {#if expanded}
        <ul>
          {#each parts.done as link (link.repo + "#" + link.number)}
            <li><IssueLinkRow {link} {forge} {repo} crossedOut /></li>
          {/each}
        </ul>
      {/if}
    {/if}
    {#if !listedAll}
      <p class="details-note">
        Showing the first {subIssues.length} of {counts.total}.
      </p>
    {/if}
  </DetailsSection>
{/if}

<style>
  .progress {
    margin: 0 0 6px;
    font-size: 0.8125rem;
    color: var(--ink-2);
  }
  .bar {
    height: 6px;
    border-radius: 3px;
    overflow: hidden;
    background: var(--border);
    margin-bottom: 8px;
  }
  .bar > span {
    display: block;
    height: 100%;
    background: var(--good);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .fold {
    min-height: var(--tap);
    padding: 0 8px;
    border: 0;
    background: none;
    color: var(--accent-text);
    font: inherit;
    cursor: pointer;
  }
  .fold:hover {
    text-decoration: underline;
  }
</style>
