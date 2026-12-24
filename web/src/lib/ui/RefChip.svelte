<!--
@component
A git ref drawn as one shape (#8252): a branch name, a release tag or a deployed
version, in the package pill's round outline, monospace, with an icon. With
`onclick` it is a native button, the way the latest release tag opens its
dialog; without, plain text. `prefix` is read but not shown, so a screen
reader hears "Branch main" where a sighted reader sees the icon.
-->
<script lang="ts">
  import type { Range } from "#lib/search-marks.js";
  import AttrIcon from "./AttrIcon.svelte";
  import type { AttrIconName } from "./attr-chip-model.js";
  import Marked from "./Marked.svelte";

  let {
    text,
    icon,
    prefix,
    label,
    title,
    id,
    testid,
    class: className,
    haspopup = false,
    onclick,
    marks = [],
  }: {
    text: string;
    icon?: AttrIconName;
    prefix?: string;
    // A button's whole accessible name, when the text alone isn't enough.
    label?: string;
    title?: string;
    id?: string;
    testid?: string;
    class?: string;
    haspopup?: boolean;
    onclick?: (event: MouseEvent) => void;
    // What a search matched in `text`.
    marks?: Range[];
  } = $props();
</script>

{#snippet body()}
  <span class="ref-chip" class:action={!!onclick}>
    {#if icon}<AttrIcon name={icon} />{/if}{#if prefix}<span class="sr-only">
        {prefix + " "}
      </span>{/if}<span class="ref-chip-text">
      <Marked {text} ranges={marks} />
    </span>
  </span>
{/snippet}

{#if onclick}<button
    type="button"
    class={[className, "ref-chip-button"]}
    {id}
    {title}
    data-testid={testid}
    aria-label={label}
    aria-haspopup={haspopup ? "dialog" : undefined}
    {onclick}
  >
    {@render body()}
  </button>{:else}{@render body()}{/if}

<style>
  /* The package pill's shape: round, outlined, a faint fill. 20px tall so a
     meta line doesn't grow; a button's is 24px. */
  .ref-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
    min-height: 20px;
    box-sizing: border-box;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--neutral-bg);
    color: var(--ink-2);
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1;
    vertical-align: middle;
    white-space: nowrap;
  }
  .ref-chip-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* A search's mark past the cut opens the name (fit-marked-cuts.ts). */
  :global(.ref-chip[data-open-cut]) {
    padding-block: 3px;
    border-radius: 12px;
    line-height: 1.4;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .ref-chip.action {
    min-height: 24px;
    color: var(--ink);
  }
  .ref-chip.action .ref-chip-text {
    text-decoration: underline;
  }
  /* The button is the tap target: 24px, and 44px on a phone, around a chip
     that keeps its drawn size. Above the row's stretched link. */
  .ref-chip-button {
    appearance: none;
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    min-width: 0;
    max-width: 100%;
    min-height: 24px;
    margin: 0;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .ref-chip-button:hover .ref-chip {
    border-color: var(--border-strong);
  }
  .ref-chip-button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    border-radius: 999px;
  }
  @media (width <= 760px) {
    .ref-chip-button {
      min-height: 44px;
    }
  }
</style>
