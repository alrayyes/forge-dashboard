<script lang="ts">
  // Said once above the list for the rows marked Earlier data (#5127), for a
  // forge that is down or still starting up.
  // The page hands over a new list every second, which is what keeps the
  // relative age counting (#3745). It holds nothing focusable.
  import { earlierDataNotice } from "#lib/earlier-data.js";
  import type { NoticeForge } from "./notice-forges.js";

  let {
    forges,
    besideBanner = false,
    ago,
  }: {
    // The forges to name; none draws nothing.
    forges: NoticeForge[];
    // Whether another notice already carries the sentence about marked
    // rows, so that this only names the other forge.
    besideBanner?: boolean;
    // The age of the rows, as the page words it ("5m ago").
    ago: (iso: string) => string;
  } = $props();

  const copy = $derived(
    forges.length > 0 ? earlierDataNotice(forges, ago, besideBanner) : null,
  );
  // What it has to say, the counting age apart.
  const news = $derived(JSON.stringify([forges, besideBanner]));
</script>

<!-- Drawn anew only when it would say something else, so a screen reader hears
     it once. The age sits in its own live=off span, so counting is not read
     out. -->
{#if copy}
  {#key news}
    <div id="earlier-data-notice" class="earlier-data-notice" role="status">
      {copy.before}{#if copy.age}<span class="earlier-data-age" aria-live="off">
          {copy.age.text}
        </span>{/if}{copy.after}
    </div>
  {/key}
{/if}

<style>
  /* :global(...):where(*), as in features/rows/AuthorAndTimes.svelte. */
  :global(.earlier-data-notice):where(*) {
    background: var(--warning-bg);
    border: 1px solid var(--warning);
    border-radius: var(--radius);
    padding: 12px 16px;
    margin-bottom: 16px;
    font-size: 0.875rem;
    color: var(--ink);
    overflow-wrap: anywhere;
  }
</style>
