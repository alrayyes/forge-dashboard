<!--
@component
The confirm behind Update all: the rows on offer, grouped by repository, each
with a box that starts ticked. `open` shows it with Cancel focused. The title
and the button count the ticks. Update closes it and hands back the rows it
listed and the ones unticked; Cancel and Escape ask for nothing.
-->
<script lang="ts" module>
  export type UpdateAllRow = {
    forge: string;
    repo: string;
    number: number;
    title: string;
  };
</script>

<script lang="ts" generics="Row extends UpdateAllRow">
  import { flushSync } from "svelte";
  import { pageSwitchLabel } from "#lib/data/auto-update.js";
  import { bulkConfirmTitle } from "#lib/data/bulk-copy.js";
  import { forgeLabelOf } from "#lib/data/forges.js";
  import ForgeBadge from "#lib/ForgeBadge.svelte";
  import type { KeepOffer } from "./bulk-actions.js";
  import { createKeepChoice } from "./keep-choice.svelte.js";
  import ModeChoice from "./ModeChoice.svelte";

  type Line = { item: Row; unticked: boolean };

  let dialog: HTMLDialogElement;
  let cancel: HTMLButtonElement;
  // Raw, so the rows handed back are the ones handed in.
  let lines = $state.raw<Line[]>([]);
  let confirmed: (shown: Row[], unticked: Row[]) => void = () => {};

  const keep = createKeepChoice();

  const ticked = $derived(lines.filter((line) => !line.unticked).length);
  const noun = $derived(`pull request${ticked === 1 ? "" : "s"}`);
  // With nothing to update the header button is named after the lasting
  // setting, so the title and the confirm are too (#8930).
  const settingOnly = $derived(keep.offered && !lines.length);
  // Why the confirm can't be pressed, or undefined where it can.
  const why = $derived.by(() => {
    if (keep.keeping) return undefined;
    if (keep.choice === undefined)
      return "Choose Keep updating to turn on Auto-update all.";
    return ticked ? undefined : "Tick a pull request to update it.";
  });
  const groups = $derived([
    ...Map.groupBy(lines, ({ item }) => `${item.forge} ${item.repo}`),
  ]);

  export function open(
    rows: readonly Row[],
    onconfirm: (shown: Row[], unticked: Row[]) => void,
    keepOffer?: KeepOffer,
  ) {
    confirmed = onconfirm;
    keep.reset(keepOffer, rows.length === 0);
    // New lines each time, so every box is drawn anew and ticked.
    lines = rows.map((item) => ({ item, unticked: false }));
    flushSync();
    dialog.showModal();
    // Cancel is the safe default.
    cancel.focus();
  }

  function confirm() {
    dialog.close();
    confirmed(
      lines.map((line) => line.item),
      lines.filter((line) => line.unticked).map((line) => line.item),
    );
  }
</script>

<dialog
  bind:this={dialog}
  id="update-all-dialog"
  class="update-all-dialog"
  aria-labelledby="update-all-title"
>
  <h2 id="update-all-title">
    {#if settingOnly}
      {pageSwitchLabel(false)} pull requests?
    {:else if keep.keeping}
      Keep pull requests up to date?
    {:else}
      {lines.length
        ? bulkConfirmTitle("Update", ticked)
        : "Update pull requests?"}
    {/if}
  </h2>
  {#if keep.offered}
    <ModeChoice
      name="update-all-mode"
      choice={keep.choice}
      keepLabel="Keep updating"
      nothing={lines.length ? undefined : "update"}
      onpick={keep.pick}
    />
  {/if}
  {#if keep.keeping}
    <div class="keep-text">
      <p>
        Keeps every pull request on this page up to date, including new ones,
        whatever the filters show. This includes repositories where Auto-update
        is off and pull requests you switched off yourself. Drafts,
        release-please pull requests and ignored repositories are left alone.
      </p>
      <p>
        Each merge puts the other branches behind, so this can start many CI
        runs. Turn it off with the Auto-update all switch.
      </p>
    </div>
  {/if}
  <p id="update-all-intro" hidden={keep.keeping || !lines.length}>
    Brings each ticked branch up to date with its base branch.
  </p>
  <ul class="update-all-list" id="update-all-list" hidden={keep.keeping}>
    {#each groups as [key, group] (key)}
      {const { forge, repo } = $derived(group[0].item)}
      <li>
        <h3><ForgeBadge {forge} /> {repo}</h3>
        <ul aria-label={repo}>
          {#each group as line (line)}
            <li class="update-all-item">
              <label class="update-all-label">
                <input
                  type="checkbox"
                  checked
                  onchange={(event) => {
                    const unticked = !event.currentTarget.checked;
                    // Raw rows, so the list is handed a new one.
                    lines = lines.map((l) => {
                      if (l === line) l.unticked = unticked;
                      return l;
                    });
                  }}
                /><span class="update-all-text">
                  <span class="sr-only">{forgeLabelOf(forge)} {repo}</span>
                  #{line.item.number} · {line.item.title}
                </span>
              </label>
            </li>
          {/each}
        </ul>
      </li>
    {/each}
  </ul>
  {#if keep.failed}
    <p class="keep-failed" role="alert">
      Couldn't turn on Auto-update all. It's still off.
    </p>
  {/if}
  {#if why}
    <p id="update-all-why">{why}</p>
  {/if}
  <div class="update-all-actions">
    <button
      bind:this={cancel}
      type="button"
      id="update-all-cancel"
      onclick={() => dialog.close()}
    >
      Cancel
    </button>
    <button
      type="button"
      id="update-all-confirm"
      aria-disabled={why || keep.saving ? "true" : undefined}
      aria-describedby={why ? "update-all-why" : undefined}
      onclick={() => {
        if (why) return;
        if (keep.keeping) keep.save(() => dialog.close());
        else confirm();
      }}
    >
      {#if settingOnly}
        {pageSwitchLabel(false)}
      {:else if keep.keeping}
        Keep updating
      {:else}
        {lines.length ? `Update ${ticked} ${noun}` : "Update"}
      {/if}
    </button>
  </div>
  <p class="update-all-hint keyboard-only">Esc closes this.</p>
</dialog>

<style>
  :global(.update-all-actions button):where(*) {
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
  :global(#update-all-confirm):where(*) {
    color: var(--accent-ink);
    background: var(--accent);
    border-color: var(--accent);
  }
  :global(#update-all-confirm[aria-disabled="true"]):where(*) {
    cursor: default;
    opacity: 0.7;
  }
  :global(.update-all-dialog):where(*)::backdrop {
    background: var(--backdrop);
  }
  :global(.update-all-dialog):where(*) {
    width: min(36rem, calc(100vw - 32px));
    max-height: calc(100vh - 32px);
    padding: 16px;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
  }
  :global(.update-all-dialog h2):where(*) {
    margin: 0 0 8px;
    font-size: 1rem;
  }
  :global(.update-all-dialog p):where(*) {
    margin: 0 0 12px;
    font-size: 0.8125rem;
    color: var(--ink-2);
  }
  :global(.update-all-list):where(*) {
    max-height: 40vh;
    margin: 0 0 12px;
    padding: 0;
    overflow-y: auto;
    list-style: none;
    font-size: 0.8125rem;
  }
  :global(.update-all-list ul):where(*) {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  :global(.update-all-list h3):where(*) {
    margin: 4px 0 0;
    font-size: 0.8125rem;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  :global(.update-all-item):where(*) {
    overflow-wrap: anywhere;
  }
  :global(.update-all-label):where(*) {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
    cursor: pointer;
  }
  :global(.update-all-label input):where(*) {
    flex: none;
    width: 24px;
    height: 24px;
    margin: 0;
  }
  :global(.update-all-actions):where(*) {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  :global(.update-all-dialog .update-all-hint):where(*) {
    margin: 12px 0 0;
    font-size: 0.75rem;
    color: var(--ink-3);
  }
  /* On a phone the confirm is a sheet pinned to the bottom edge. */
  @media (max-width: 600px) {
    :global(.update-all-dialog):where(*) {
      width: 100vw;
      max-width: 100vw;
      margin: auto 0 0;
      border-radius: var(--radius) var(--radius) 0 0;
    }
    :global(.update-all-list):where(*) {
      max-height: 50vh;
    }
    :global(.update-all-actions button):where(*) {
      flex: 1;
    }
  }
</style>
