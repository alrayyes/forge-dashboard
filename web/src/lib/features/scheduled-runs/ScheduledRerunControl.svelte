<!--
@component
"Rerun failed checks" above the jobs of a scheduled run in the Pipeline checks
panel. It offers what the run's row offers, and only while the panel lists the
run the server holds the failure of.
-->
<script lang="ts">
  import type { SourceControlProps } from "#lib/check-feed.js";
  import { forgeLabelOf } from "#lib/data/forges.js";
  import { tickingNow } from "#lib/time.svelte.js";
  import StatusBlock from "#lib/ui/StatusBlock.svelte";
  import {
    rerunScheduledRun,
    runSignature,
    scheduledRerunOffer,
    scheduledRerunView,
  } from "#lib/scheduled-rerun.svelte.js";

  let { row, runId, onQueued }: SourceControlProps = $props();

  const signature = $derived(
    runSignature(row.lastRun?.url, row.lastRun?.finishedAt),
  );
  const attempt = $derived(scheduledRerunView(row, signature, tickingNow()));
  const rerunOffer = $derived(scheduledRerunOffer(row, attempt));
  const shown = $derived(runId === undefined || runId === row.lastRun?.id);

  let said = $state("");

  async function rerun() {
    said = "";
    await rerunScheduledRun(row, signature, onQueued);
    if (scheduledRerunView(row, signature, Date.now()).queued)
      said = `Rerun queued for ${row.name} in ${row.fullName}.`;
  }
</script>

<p class="sr-only" role="status">{said}</p>
{#if shown}
  {#if rerunOffer.offer}
    <button
      type="button"
      class={["row-action", attempt.queued && "row-action-outlined"]}
      aria-disabled={attempt.queued || attempt.sending || undefined}
      onclick={rerun}
    >
      {attempt.queued ? "Rerun queued" : "Rerun failed checks"}
    </button>
  {/if}
  {#if rerunOffer.cannot}
    <p class="pipeline-rerun-status">{rerunOffer.cannot}</p>
  {/if}
  {#if attempt.failure}
    <div class="status-area" role="alert">
      <StatusBlock
        id="pipeline-scheduled-rerun"
        level="error"
        message={attempt.failure.passes
          ? "Couldn’t rerun the failed checks"
          : `${forgeLabelOf(row.forge)} refused the rerun`}
        next={attempt.failure.message}
        fix={false}
      />
    </div>
  {/if}
{/if}
