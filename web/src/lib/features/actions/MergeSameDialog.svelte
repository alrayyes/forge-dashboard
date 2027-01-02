<!--
@component
The dialog behind a same-title group's "Merge N" (#6208): a tick per pull
request with Cancel focused, then the run. `read` gives the members as they are
now; one that moved or stopped being mergeable while the dialog was open is
taken off the list, with a note. The run goes on if the dialog is closed.
-->
<script lang="ts" module>
  import type { MemberOutcome, MergeSameRow } from "./merge-same-run.js";

  export type MergeSameRequest = {
    title: string;
    read: () => MergeSameRow[];
    merge: (key: string, head: string) => Promise<MemberOutcome>;
    /** Changes whenever `read` may answer differently. */
    watch: Node;
    /** The dialog closed and focus had nowhere to go back to. */
    onclosed: () => void;
  };
</script>

<script lang="ts">
  import { flushSync } from "svelte";
  import { CONFIRM_GUARD_MS } from "#lib/data/confirm-arm.js";
  import { mergeSame, type RunStatus, runSummary } from "./merge-same-run.js";

  const STATUS_WORDS: Record<RunStatus, string> = {
    waiting: "Waiting",
    merging: "Merging…",
    merged: "Merged",
    queued: "Added to the merge queue",
    refused: "Refused",
    "head-moved": "Refused: the head changed",
    skipped: "Skipped",
    "not-attempted": "Not attempted",
  };

  let dialog: HTMLDialogElement;
  let cancel: HTMLButtonElement | undefined = $state();
  let close: HTMLButtonElement | undefined = $state();

  let request: MergeSameRequest | undefined = $state.raw();
  let rows = $state.raw<MergeSameRow[]>([]);
  let unticked = $state.raw<readonly string[]>([]);
  let dropped = $state.raw<string[]>([]);
  let run = $state.raw<MergeSameRow[] | undefined>();
  let statuses = $state.raw<RunStatus[]>([]);
  let rateLimit = $state.raw<{ resetsAt?: string } | undefined>();
  let running = $state(false);
  // Why each skipped member was not sent, by its key.
  let skipped = $state.raw<Record<string, string>>({});
  // Another group was asked for while this run was on.
  let held = $state(false);
  let openedAt = 0;
  let watcher: MutationObserver | undefined;

  const ticked = $derived(
    rows.filter((row) => !row.blocker && !unticked.includes(row.key)),
  );
  const repositories = $derived(new Set(ticked.map((row) => row.repo)).size);

  const plural = (n: number) => (n === 1 ? "" : "s");

  function retryWords(resetsAt: string | undefined): string {
    const until = resetsAt ? Date.parse(resetsAt) - Date.now() : Number.NaN;
    if (!Number.isFinite(until)) return "Try again once it resets.";
    const minutes = Math.max(1, Math.ceil(until / 60_000));
    return `Try again in about ${minutes} minute${plural(minutes)}.`;
  }

  // Takes off what can no longer be merged as it was shown.
  function reread() {
    const now = new Map(request?.read().map((row) => [row.key, row]));
    const out: string[] = [];
    rows = rows.filter((row) => {
      if (row.blocker) return true;
      const next = now.get(row.key);
      const why = !next
        ? "no longer open"
        : (next.blocker ??
          (next.head === row.head ? null : "the branch changed"));
      if (why) out.push(`${row.repo} #${row.number}, ${why}.`);
      return !why;
    });
    if (out.length) dropped = [...dropped, ...out];
  }

  export function open(next: MergeSameRequest) {
    // A run still going is shown again; a second one does not start beside it.
    if (running) {
      held = true;
      dialog.showModal();
      close?.focus();
      return;
    }
    request = next;
    rows = next.read();
    unticked = [];
    dropped = [];
    run = undefined;
    rateLimit = undefined;
    skipped = {};
    held = false;
    flushSync();
    dialog.showModal();
    openedAt = Date.now();
    // Cancel is the safe default.
    cancel?.focus();
    watcher?.disconnect();
    watcher = new MutationObserver(reread);
    watcher.observe(next.watch, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
  }

  async function start(event: MouseEvent) {
    // The second tap of a double tap on the opener can land here, which is no
    // decision. A single press is.
    if (Date.now() - openedAt < CONFIRM_GUARD_MS && event.detail !== 1) return;
    reread();
    const chosen = ticked;
    const merge = request?.merge;
    if (!chosen.length || !merge) return;
    watcher?.disconnect();
    run = chosen;
    statuses = chosen.map(() => "waiting");
    running = true;
    flushSync();
    close?.focus();
    const result = await mergeSame(
      chosen,
      async (row) => {
        const outcome = await merge(row.key, row.head);
        if (outcome.kind === "skipped")
          skipped = { ...skipped, [row.key]: outcome.reason };
        return outcome;
      },
      (next) => {
        statuses = next;
      },
    );
    rateLimit = result.rateLimit;
    running = false;
  }

  function closed() {
    watcher?.disconnect();
    // The browser puts focus back on the opener while it is still there. With
    // the opener gone, focus is on the body, or still on a button in here.
    const at = document.activeElement;
    if (at === document.body || dialog.contains(at)) request?.onclosed();
  }

  function tick(key: string, on: boolean) {
    const others = unticked.filter((other) => other !== key);
    unticked = on ? others : [...others, key];
  }
</script>

<dialog
  bind:this={dialog}
  class="merge-same-dialog"
  aria-labelledby="merge-same-title"
  onclose={closed}
>
  {#if run}
    <h2 id="merge-same-title">
      Merging {run.length} pull request{plural(run.length)}
    </h2>
    <p class="merge-same-intro" role={rateLimit ? "alert" : undefined}>
      {#if rateLimit}
        Stopped: the forge is rate limiting. Nothing further was attempted.
        {retryWords(rateLimit.resetsAt)}
      {:else}
        One at a time. You can close this dialog; the run keeps going.
      {/if}
    </p>
    <ul>
      {#each run as row, i (row.key)}
        <li class="merge-same-item">
          <label>
            <input type="checkbox" checked disabled />
            <span>{row.repo} #{row.number}</span>
          </label>
          <span class="merge-same-status" data-status={statuses[i]}>
            {STATUS_WORDS[statuses[i] ?? "waiting"]}{skipped[row.key]
              ? `: ${skipped[row.key]}`
              : ""}
          </span>
        </li>
      {/each}
    </ul>
    <p class="merge-same-busy" role="status">
      {held && running
        ? "This run is still going. Open another group once it is done."
        : ""}
    </p>
    <div class="merge-same-actions">
      <p class="merge-same-summary" role="status">{runSummary(statuses)}</p>
      <button bind:this={close} type="button" onclick={() => dialog.close()}>
        Close
      </button>
      <button
        type="button"
        class="merge-same-primary"
        disabled={running}
        onclick={() => dialog.close()}
      >
        Done
      </button>
    </div>
  {:else}
    <h2 id="merge-same-title">
      Merge {ticked.length} pull request{plural(ticked.length)}?
    </h2>
    <p class="merge-same-intro">
      Same update in {repositories} repositor{repositories === 1 ? "y" : "ies"}:
      <b>{request?.title}</b>. They merge one at a time, each at the commit you
      see now. Nothing merges until you press Merge {ticked.length}.
    </p>
    <ul>
      {#each rows as row (row.key)}
        <li class="merge-same-item">
          <label>
            <input
              type="checkbox"
              checked={!row.blocker && !unticked.includes(row.key)}
              disabled={Boolean(row.blocker)}
              onchange={(event) => tick(row.key, event.currentTarget.checked)}
            />
            <span>
              {row.repo} #{row.number} · {row.blocker ?? "green, mergeable"}
            </span>
          </label>
          {#if row.blocker}
            <span class="merge-same-status">Not included</span>
          {/if}
        </li>
      {/each}
    </ul>
    <p class="merge-same-dropped" role="status">
      {dropped.length ? `Left out: ${dropped.join(" ")}` : ""}
    </p>
    <div class="merge-same-actions">
      <button bind:this={cancel} type="button" onclick={() => dialog.close()}>
        Cancel
      </button>
      <button
        type="button"
        class="merge-same-primary"
        disabled={ticked.length === 0}
        onclick={start}
      >
        Merge {ticked.length}
      </button>
    </div>
  {/if}
</dialog>

<style>
  dialog {
    width: min(36rem, calc(100vw - 32px));
    max-height: calc(100vh - 32px);
    padding: 16px;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
  }
  dialog::backdrop {
    background: var(--backdrop);
  }
  h2 {
    margin: 0 0 8px;
    font-size: 1rem;
  }
  p {
    margin: 0 0 12px;
    font-size: 0.8125rem;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  .merge-same-dropped:empty,
  .merge-same-busy:empty {
    margin: 0;
  }
  ul {
    max-height: 40vh;
    margin: 0 0 12px;
    padding: 0 2px;
    overflow-y: auto;
    list-style: none;
    font-size: 0.8125rem;
  }
  .merge-same-item {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0 12px;
  }
  .merge-same-item + .merge-same-item {
    border-top: 1px solid var(--border);
  }
  label {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    min-height: 44px;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  input {
    flex: none;
    width: 24px;
    height: 24px;
    margin: 0;
  }
  .merge-same-status {
    color: var(--ink-2);
    font-weight: 600;
  }
  .merge-same-status[data-status="merged"] {
    color: var(--good);
  }
  .merge-same-status[data-status="refused"],
  .merge-same-status[data-status="head-moved"] {
    color: var(--critical);
  }
  .merge-same-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    align-items: center;
    gap: 8px;
  }
  .merge-same-summary {
    margin: 0 auto 0 0;
  }
  button {
    min-height: 44px;
    padding: 6px 14px;
    font-family: inherit;
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    cursor: pointer;
  }
  .merge-same-primary {
    color: var(--accent-ink);
    background: var(--accent);
    border-color: var(--accent);
  }
  button:disabled {
    cursor: default;
    opacity: 0.7;
  }
  /* On a phone the confirm is a sheet pinned to the bottom edge. */
  @media (max-width: 600px) {
    dialog {
      width: 100vw;
      max-width: 100vw;
      margin: auto 0 0;
      border-radius: var(--radius) var(--radius) 0 0;
    }
    ul {
      max-height: 50vh;
    }
    .merge-same-actions {
      flex-direction: column;
      align-items: stretch;
    }
  }
</style>
