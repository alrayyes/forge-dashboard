<script lang="ts">
  // The card under the dialog's toolbar that lists the runs to cancel, one
  // asked about at a time. The dialog owns every run's state.
  import {
    cancelText,
    runLabel,
    type ActiveRun,
  } from "#lib/dialogs/cancel-run.js";

  export type CancelEntry = {
    run: ActiveRun;
    state?: {
      phase: "confirm" | "cancelling" | "stalled" | "cancelled" | "refused";
      message?: string;
    };
  };

  let {
    entries,
    shut,
    lock,
    onchoose,
    onkeep,
    onconfirm,
    onclose,
  }: {
    entries: CancelEntry[];
    // The list is shut: only what is still under way or was refused shows.
    shut: boolean;
    // The forge's reason the token may not cancel, or "". With the list shut,
    // the text the dialog already shows about it.
    lock: string;
    onchoose: (run: ActiveRun) => void;
    onkeep: (run: ActiveRun) => void;
    onconfirm: (run: ActiveRun) => void;
    onclose: () => void;
  } = $props();

  function unfinished(jobs: string[]): string {
    if (jobs.length === 0) return "Everything still going in it";
    const noun = jobs.length === 1 ? "job" : "jobs";
    return `${jobs.length} unfinished ${noun}: ${jobs.join(", ")}`;
  }
</script>

{#snippet choose(run: ActiveRun)}
  <button
    type="button"
    class="row-action row-action-outlined cancel-picker-button"
    data-cancel-run={run.runId}
    onclick={() => onchoose(run)}
  >
    Cancel…
    <span class="sr-only">run: {run.bare ? "this run" : run.label}</span>
  </button>
{/snippet}

{#if shut}
  {#each entries as { run, state } (run.runId)}
    <!-- No live role: the dialog has already said each of these. -->
    {#if state?.phase === "cancelling"}
      <p class="pipeline-rerun-status cancel-picker-shut">
        Cancelling {runLabel(run)}…
      </p>
    {:else if state?.phase === "stalled"}
      <p class="pipeline-rerun-status cancel-picker-shut">{state.message}</p>
    {:else if state?.phase === "refused" && !lock}
      <p class="cancel-picker-refused cancel-picker-shut">
        Couldn't cancel {runLabel(run)}: {state.message}
      </p>
    {/if}
  {/each}
{:else}
  <section
    id="pipeline-cancel-picker"
    class="cancel-picker"
    data-testid="cancel-picker"
    aria-labelledby="pipeline-cancel-title"
  >
    <div class="cancel-picker-header">
      <h3 id="pipeline-cancel-title">Cancel a run</h3>
      <button
        type="button"
        class="row-action row-action-outlined cancel-picker-button"
        onclick={onclose}
      >
        Close
      </button>
    </div>
    <ul>
      {#each entries as { run, state } (run.runId)}
        <li data-testid="cancel-run-{run.runId}">
          {#if state?.phase === "confirm"}
            <div
              class="cancel-picker-confirm"
              role="group"
              aria-label="Confirm cancelling {runLabel(run)}"
            >
              <p>
                Cancel the whole run <strong>{runLabel(run)}</strong>? It stops
                {run.jobs.length === 0
                  ? "everything still going in it."
                  : run.jobs.length === 1
                    ? `its one unfinished job: ${run.jobs[0]}.`
                    : `all ${run.jobs.length} of its unfinished jobs: ${run.jobs.join(", ")}.`}
                This can't be undone.
              </p>
              <button
                type="button"
                class="row-action confirm cancel-picker-button"
                data-cancel-confirm={run.runId}
                onclick={() => onconfirm(run)}
              >
                Yes, cancel run
              </button>
              <button
                type="button"
                class="row-action row-action-outlined cancel-picker-button"
                onclick={() => onkeep(run)}
              >
                Keep running
              </button>
            </div>
          {:else if state?.phase === "cancelling"}
            <p class="pipeline-rerun-status" role="status">
              Cancelling {runLabel(run)}…
            </p>
          {:else if state?.phase === "stalled"}
            <p class="pipeline-rerun-status" role="status">{state.message}</p>
            {@render choose(run)}
          {:else if state?.phase === "cancelled"}
            <p class="pipeline-rerun-status" role="status">
              {runLabel(run)} was cancelled.
            </p>
          {:else if state?.phase === "refused"}
            <p class="cancel-picker-refused" role="alert">
              Couldn't cancel {runLabel(run)}: {state.message}
            </p>
          {:else if lock}
            <p class="pipeline-rerun-status">
              {cancelText(run)} isn't available. {lock}
            </p>
          {:else}
            <div class="cancel-picker-run">
              <p class="cancel-picker-name">{runLabel(run)}</p>
              <p class="cancel-picker-jobs">{unfinished(run.jobs)}</p>
            </div>
            {@render choose(run)}
          {/if}
        </li>
      {/each}
    </ul>
  </section>
{/if}

<style>
  .cancel-picker {
    margin-bottom: 12px;
    padding: 0 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  .cancel-picker-header,
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    padding: 8px 0;
  }
  h3 {
    margin: 0;
    font-size: 0.8125rem;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    border-top: 1px solid var(--border);
    overflow-wrap: anywhere;
  }
  p {
    margin: 0;
    font-size: 0.78125rem;
  }
  .cancel-picker-run {
    flex: 1 1 12rem;
    min-width: 0;
  }
  .cancel-picker-name {
    font-weight: 600;
  }
  .cancel-picker-jobs {
    color: var(--ink-2);
  }
  .cancel-picker-confirm {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }
  .cancel-picker-confirm p {
    flex-basis: 100%;
  }
  .cancel-picker-refused {
    color: var(--critical);
  }
  .cancel-picker-shut {
    margin-bottom: 8px;
    overflow-wrap: anywhere;
  }
  .cancel-picker-button {
    min-height: 44px;
  }
</style>
