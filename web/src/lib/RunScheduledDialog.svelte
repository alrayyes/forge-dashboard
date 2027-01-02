<!--
@component
The "Run a workflow" drawer a scheduled run's row or a missed line of Needs you
opens, holding the same form as the pipeline checks dialog, held to the row's
workflow. It is open for as
long as it is mounted.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { forgeLabelOf } from "#lib/data/forges.js";
  import { readWorkflows, type Workflows } from "#lib/run-workflow.js";
  import DialogHeader from "#lib/ui/DialogHeader.svelte";
  import type { ScheduledRow } from "#lib/features/scheduled-runs/index.js";

  let {
    row,
    startRef,
    onsend,
    onclose,
  }: {
    // A row, or a missed line of Needs you.
    row: {
      forge: string;
      fullName: string;
      workflow: string;
      name: string;
    };
    // The repository's default branch, or "" when it isn't known.
    startRef: string;
    // As RunWorkflow's, with whether the drawer is still open to say it.
    onsend: (
      workflowName: string,
      ref: string,
    ) => (error: string | undefined, open: boolean) => void;
    onclose: () => void;
  } = $props();

  let dialog: HTMLDialogElement;
  let initial = $state.raw<Workflows | null>(null);
  let refusal = $state("");

  const form = () => import("#lib/RunWorkflow.svelte");

  // Why there is no form, or "" when there is one to show.
  function refusalOf({ workflows, canRun, reason }: Workflows): string {
    if (!canRun) return reason ?? "Your connection may not start it from here.";
    if (workflows.some((w) => w.file === row.workflow)) return "";
    const at = startRef || "the default branch";
    return `${row.name} can’t be run by hand on ${at}.`;
  }

  async function read() {
    try {
      const answer = await readWorkflows(row.forge, row.fullName, startRef);
      refusal = refusalOf(answer);
      if (!refusal) initial = answer;
    } catch (err) {
      refusal = `Couldn’t read the workflows. ${(err as Error).message}`;
    }
  }

  onMount(() => {
    dialog.showModal();
    read();
  });

  // A click that lands on the dialog itself is one outside it.
  function outside(event: MouseEvent) {
    if (event.target === dialog) dialog.close();
  }
</script>

<dialog
  bind:this={dialog}
  class="pipeline-dialog"
  aria-labelledby="sched-run-title"
  {onclose}
  onclick={outside}
>
  <DialogHeader
    class="pipeline-dialog-header"
    align="start"
    title="Run a workflow"
    titleId="sched-run-title"
    titleClass="pipeline-dialog-title"
    closeLabel="Close"
    closeClass="pipeline-dialog-close"
    onclose={() => dialog.close()}
  >
    <p class="pipeline-dialog-subtitle">
      {row.fullName}{startRef ? ` · ${startRef}` : ""}
    </p>
  </DialogHeader>
  {#if initial}
    {#await form() then { default: RunWorkflow }}
      <RunWorkflow
        forge={row.forge}
        fullName={row.fullName}
        forgeName={forgeLabelOf(row.forge)}
        {startRef}
        {initial}
        chosen={row.workflow}
        locked
        oncancel={() => dialog.close()}
        onstarted={() => dialog?.close()}
        onsend={(name, ref) => {
          const answered = onsend(name, ref);
          // An answer can arrive after the close unmounted the dialog.
          return (error) => answered(error, dialog?.open === true);
        }}
      />
    {/await}
  {:else}
    <div class="pipeline-dialog-body">
      <p role="status">{refusal || "Reading the workflow…"}</p>
    </div>
  {/if}
</dialog>
