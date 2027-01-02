<!--
@component
A failed branch's failed jobs, each its own button that opens the pipeline
panel at that job, then "+N more" when there are more than three, which opens
the panel as it is. The group is named "Failed jobs" for a screen reader and
carries no visible label. Each chip's visible text leads its name, and a hidden
"failed" ends it (WCAG 2.5.3); the glyph says it for the eye, so colour is not
the only cue (WCAG 1.4.1). The caller decides what opening does.
-->
<script lang="ts">
  import type { Range } from "#lib/ui/search-marks.js";
  import CheckGlyphs from "./CheckGlyphs.svelte";
  import { failedJobChips } from "./failed-job-chips.js";
  import Marked from "./Marked.svelte";

  let {
    jobs,
    onopen,
    marks = () => [],
  }: {
    jobs: readonly string[];
    // The button that was pressed, and the job it names; none for "+N more".
    onopen: (button: HTMLElement, job?: string) => void;
    // What a search matched in a job's name.
    marks?: (job: string) => Range[];
  } = $props();

  const shown = $derived(failedJobChips(jobs, (job) => marks(job).length > 0));
</script>

{#if shown.chips.length > 0}
  <div class="job-chips" role="group" aria-label="Failed jobs">
    {#each shown.chips as job (job)}
      <button
        type="button"
        class="job-chip"
        data-testid="failed-job-chip"
        onclick={(e) => onopen(e.currentTarget, job)}
      >
        <CheckGlyphs state="failure" /><span class="job-chip-name">
          <Marked text={job} ranges={marks(job)} />
        </span><span class="sr-only"> failed</span>
      </button>
    {/each}
    {#if shown.more > 0}
      <button
        type="button"
        class="job-chip job-chip-more"
        data-testid="failed-job-more"
        onclick={(e) => onopen(e.currentTarget)}
      >
        +{shown.more} more<span class="sr-only"> failed jobs</span>
      </button>
    {/if}
  </div>
{/if}

<style>
  .job-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }
  .job-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    box-sizing: border-box;
    max-width: 100%;
    min-height: 24px;
    padding: 1px 8px;
    border: 1px solid var(--critical);
    border-radius: 6px;
    background: transparent;
    color: var(--critical);
    font: inherit;
    font-size: 0.75rem;
    font-weight: 500;
    line-height: 1.2;
    cursor: pointer;
  }
  .job-chip:hover {
    background: color-mix(in srgb, var(--critical) 10%, transparent);
  }
  .job-chip :global(.check-glyph) {
    width: 12px;
    height: 12px;
    flex: none;
  }
  .job-chip-name {
    min-width: 0;
    overflow-wrap: anywhere;
    text-align: left;
  }
  .job-chip-more {
    border-color: var(--border-strong);
    color: var(--ink-2);
  }
  /* A phone's touch target (WCAG 2.5.5 as the pill keeps it). */
  @media (width <= 760px) {
    .job-chip {
      min-height: 44px;
      padding: 1px 12px;
    }
  }
</style>
