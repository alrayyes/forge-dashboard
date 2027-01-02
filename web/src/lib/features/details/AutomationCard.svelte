<script lang="ts">
  // The Automation card of the details dialog (#7281): the pull request's two
  // automatic settings as rows of one card. Auto-merge says where it stands in
  // its own row, so the dialog has no separate "Waiting for CI" block. The
  // Auto-update row is drawn by the page and put in the host below.
  import type { Snippet } from "svelte";
  import type { DialogAutoMergeOffer } from "#lib/data/offers.js";

  let {
    autoMerge,
    hasUpdate,
    autoMergeSwitch,
  }: {
    autoMerge: DialogAutoMergeOffer | null;
    // The switch itself, drawn by the page: a feature imports no other one.
    // It gets the offer, with the id of the words that describe it.
    autoMergeSwitch: Snippet<[DialogAutoMergeOffer]>;
    // Whether the page has put an Auto-update row in the host.
    hasUpdate: boolean;
  } = $props();

  let updateHost = $state<HTMLElement>();

  // Where the page puts the Auto-update row.
  export function updateElement(): HTMLElement | undefined {
    return updateHost;
  }

  const lead = $derived(autoMerge?.words?.[0]);
  const rest = $derived(autoMerge?.words?.slice(1) ?? []);
  const said = $derived(Boolean(autoMerge?.words?.length || autoMerge?.note));
  // What the offer already names (a Stopped reason) is read before the words.
  const described = $derived(
    [autoMerge?.describedby, "dialog-auto-merge-note"]
      .filter(Boolean)
      .join(" "),
  );
</script>

<section
  class="details-automation"
  aria-labelledby="details-automation-heading"
  hidden={!autoMerge && !hasUpdate}
>
  <h3 id="details-automation-heading">Automation</h3>
  <div class="details-automation-card">
    {#if autoMerge}
      <div class="details-automation-row details-auto-merge-switch">
        {@render autoMergeSwitch(
          said ? { ...autoMerge, describedby: described } : autoMerge,
        )}
        {#if said}
          <p id="dialog-auto-merge-note" class="details-auto-merge">
            {#if lead}<strong>{lead}</strong>{/if}
            {#each rest as line (line)}<span>{line}</span>{/each}
            {#if autoMerge.note}<span>{autoMerge.note}</span>{/if}
          </p>
        {/if}
      </div>
    {/if}
    <div
      class="details-automation-row details-automation-update"
      bind:this={updateHost}
      hidden={!hasUpdate}
    ></div>
  </div>
</section>

<style>
  .details-automation {
    flex: none;
    padding: 10px 18px 0;
  }
  .details-automation[hidden],
  .details-automation-row[hidden] {
    display: none;
  }
  /* The heading of a section of the body, set as the mockup's small label. */
  h3 {
    margin: 0 0 6px;
    font-size: 0.75rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-2);
  }
  .details-automation-card {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
  }
  .details-automation-row {
    padding: 4px 12px 8px;
  }
  .details-automation-row + .details-automation-row:not([hidden]) {
    border-top: 1px solid var(--border);
  }
  /* The switch fills its row: the name at the start, the track at the end. */
  .details-automation-row :global([role="switch"]) {
    inline-size: 100%;
    min-block-size: 44px;
    justify-content: space-between;
    padding-inline: 0;
    border-color: transparent;
    background: transparent;
    font-size: 0.875rem;
    font-weight: 600;
  }
  /* One track for both rows: the bigger one the Auto-update switch draws. */
  .details-automation-row :global(.row-action-switch) {
    inline-size: 34px;
    block-size: 20px;
    border-radius: 10px;
  }
  .details-automation-row :global(.row-action-thumb) {
    inline-size: 12px;
    block-size: 12px;
    border-width: 6px;
  }
  .details-automation-row :global(.auto-update-note) {
    font-size: 0.8125rem;
  }
  .details-auto-merge {
    display: flex;
    flex-direction: column;
    margin: 0;
    font-size: 0.8125rem;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  .details-auto-merge strong {
    font-weight: 600;
    color: var(--ink);
  }
</style>
