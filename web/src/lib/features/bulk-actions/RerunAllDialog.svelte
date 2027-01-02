<!--
@component
The confirm behind Rerun failed checks. It shows one of three things: the check
running (`showChecking`, `progress`), the sorted rows (`showPlan`) or what a
finished run could not queue (`showResult`). `onclose` is told each time the
dialog it opened closes, however it closes. Rerun closes it and answers.
-->
<script lang="ts" module>
  import type { UpdateAllRow } from "./UpdateAllDialog.svelte";

  export type RerunAllLines = {
    eligible: readonly UpdateAllRow[];
    leftOut: readonly { item: UpdateAllRow; reason: string }[];
  };
</script>

<script lang="ts">
  import { flushSync } from "svelte";
  import { syncScrollRegion } from "#lib/ui/scroll-region.js";
  import BulkLine from "./BulkLine.svelte";
  import ConfirmDialog from "./ConfirmDialog.svelte";

  let dialog = $state<HTMLDialogElement>();
  let list: HTMLUListElement;
  let cancel: HTMLButtonElement;

  // Nothing until the first opening.
  let mode = $state<"checking" | "plan" | "result">();
  let title = $state("Rerun pull requests?");
  let checked = $state("");
  let plan = $state.raw<RerunAllLines>();
  let refused = $state.raw<readonly string[]>([]);

  const count = $derived(plan?.eligible.length ?? 0);
  const noun = $derived(`pull request${count === 1 ? "" : "s"}`);

  let confirmed = () => {};
  let closed = () => {};
  let stopScroll: (() => void) | null = null;

  function stopWatching() {
    stopScroll?.();
    stopScroll = null;
  }

  function show(onclose: () => void) {
    // Cancel has its words and Rerun is gone before either can take focus.
    flushSync();
    if (!dialog || dialog.open) return;
    closed = onclose;
    dialog.showModal();
    cancel.focus();
  }

  function handleClose() {
    closed();
    stopWatching();
  }

  export function isOpen() {
    return dialog?.open === true;
  }

  export function showChecking(onclose: () => void) {
    mode = "checking";
    title = "Checking pull requests";
    checked = "";
    show(onclose);
  }

  export function progress(text: string) {
    checked = text;
    flushSync();
  }

  export function showPlan(lines: RerunAllLines, onconfirm: () => void) {
    plan = lines;
    confirmed = onconfirm;
    mode = "plan";
    const n = lines.eligible.length;
    title =
      n === 0
        ? "Nothing to rerun"
        : `Rerun ${n} pull request${n === 1 ? "" : "s"}?`;
    flushSync();
    stopWatching();
    if (n > 0)
      stopScroll = syncScrollRegion(list, {
        label: `Pull requests to rerun (${n})`,
      });
  }

  export function showResult(
    summary: string,
    lines: readonly string[],
    onclose: () => void,
  ) {
    mode = "result";
    title = summary;
    refused = lines;
    show(onclose);
  }

  function confirm() {
    dialog?.close();
    confirmed();
  }
</script>

<ConfirmDialog
  name="rerun-all"
  extraClass="rerun-all-dialog"
  bind:element={dialog}
  onclose={handleClose}
>
  <h2 id="rerun-all-title">{title}</h2>
  <p id="rerun-all-intro" hidden={mode === "result"}>
    Restarts only the failed jobs of each pull request, on its own forge.
  </p>
  <p
    class="rebase-all-hint"
    id="rerun-all-checking"
    role="status"
    hidden={mode !== "checking"}
  >
    {checked}
  </p>
  <div id="rerun-all-plan" hidden={mode === "checking" || mode === "result"}>
    <h3 id="rerun-all-will-title" hidden={plan && count === 0}>
      {plan ? `Will rerun (${count})` : "Will rerun"}
    </h3>
    <ul
      bind:this={list}
      class="rebase-all-list"
      id="rerun-all-list"
      aria-labelledby="rerun-all-will-title"
      hidden={plan && count === 0}
    >
      {#each plan?.eligible ?? [] as item (item)}
        <BulkLine {item} />
      {/each}
    </ul>
    <div
      class="rebase-all-left-out"
      id="rerun-all-left-out"
      hidden={!plan?.leftOut.length}
    >
      <h3 id="rerun-all-left-out-title">
        {plan ? `Can't rerun (${plan.leftOut.length})` : "Can't rerun"}
      </h3>
      <ul
        class="rebase-all-list rebase-all-left-out-list"
        id="rerun-all-left-out-list"
        aria-labelledby="rerun-all-left-out-title"
      >
        {#each plan?.leftOut ?? [] as line (line)}
          <BulkLine item={line.item} why={line.reason} />
        {/each}
      </ul>
    </div>
  </div>
  <ul class="rerun-all-result" id="rerun-all-result" hidden={mode !== "result"}>
    {#each refused as line, i (i)}
      <li>{line}</li>
    {/each}
  </ul>
  <div class="rebase-all-actions">
    <button
      bind:this={cancel}
      type="button"
      id="rerun-all-cancel"
      onclick={() => dialog?.close()}
    >
      {mode === "result" || (mode === "plan" && count === 0)
        ? "Close"
        : "Cancel"}
    </button>
    <button
      type="button"
      id="rerun-all-confirm"
      onclick={confirm}
      hidden={mode === "checking" ||
        mode === "result" ||
        (mode === "plan" && count === 0)}
    >
      {mode ? `Rerun ${count} ${noun}` : "Rerun"}
    </button>
  </div>
  <p class="rebase-all-hint keyboard-only">Esc closes this.</p>
</ConfirmDialog>
