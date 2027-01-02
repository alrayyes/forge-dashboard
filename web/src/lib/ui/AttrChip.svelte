<!--
@component
An attribute chip: something set on a pull request that holds until someone
changes it. A quiet outlined chip with a small icon and its word, no fill, no
motion and no state colour (Out of date aside), so it never reads as a CI
state. Not a button unless the caller gives it `onpress` (a row's sub-issue and
blocked chips open the dialog at their section, #8047; a branch's
"Deployment failed" mark opens a tab, #9068). While the forge can't be
asked, it is marked as an earlier answer, with the reason as its tooltip and,
after the words, as text for a screen reader.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import type { AttrChipModel } from "./attr-chip-model.js";
  import { labelParts } from "#lib/ui/label-name.js";
  import AttrIcon from "./AttrIcon.svelte";

  let {
    name,
    label,
    style,
    icon,
    note,
    earlier,
    stale,
    glyph,
    onpress,
    popup = true,
    id,
    more,
  }: AttrChipModel & {
    /** Makes the chip a button, which opens a dialog unless `popup` is false. */
    onpress?: (event: MouseEvent & { currentTarget: HTMLElement }) => void;
    /** False for a button that leads somewhere else, so it announces no dialog. */
    popup?: boolean;
    /** A glyph of the caller's own, drawn where the icon goes. */
    glyph?: Snippet;
  } = $props();

  // A scoped label shows its scope muted; the text is still the whole name.
  const parts = $derived(name === "label" ? labelParts(label) : null);
</script>

<!-- No whitespace between the nodes. -->
{#snippet content()}
  {#if icon}<AttrIcon
      name={icon}
    />{/if}{@render glyph?.()}{#if parts?.scope}<span class="label-scope">
      {parts.scope}
    </span>{parts.value}{:else}{label}{/if}{#if more}<span class="sr-only">
      {` ${more}`}
    </span>{/if}{#if note}<span class="pill-note">
      {note}
    </span>{/if}{#if stale}{" "}<span class="sr-only" id={stale.id}>
      {stale.message}
    </span>{/if}{#if earlier}<span class="sr-only">
      {` ${earlier}`}
    </span>{/if}
{/snippet}

{#if onpress}<button
    type="button"
    aria-haspopup={popup ? "dialog" : undefined}
    {id}
    onclick={onpress}
    class={[name ? `attr-chip ${name}` : "attr-chip", "pressable"]}
    {style}
    data-claim={earlier ? "carried_over" : undefined}
    data-forge={stale?.forge}
    title={stale ? stale.message : earlier || undefined}
  >
    {@render content()}
  </button>{:else}<span
    {id}
    class={[name ? `attr-chip ${name}` : "attr-chip"]}
    {style}
    data-claim={earlier ? "carried_over" : undefined}
    data-forge={stale?.forge}
    title={stale ? stale.message : earlier || undefined}
  >
    {@render content()}
  </span>{/if}

<style>
  /* Plain :global(), with no :where() to scope by: the classes say exactly
     what these are, and the rules keep the specificity they had in
     /style.css. The Merged chip's pair stays there, beside the row's. The
     colours are held to 4.5:1 by web/src/lib/attr-chip-contrast.test.ts. */
  /* A label name has no length limit. A label chip in a details dialog wraps
     its text inside its container at every width rather than running out of
     it (#3403). */
  :global(.attr-chip.label),
  :global(.attr-chip.blocked-by) {
    max-width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }

  /* Above the title's stretched-link overlay, like the milestone pill, and at
     least 24px high (WCAG 2.2, 2.5.8). */
  :global(.attr-chip.pressable) {
    position: relative;
    z-index: 1;
    min-height: 24px;
    font-family: inherit;
    cursor: pointer;
  }
  :global(.attr-chip.pressable:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  :global(.attr-chip) {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    box-sizing: border-box;
    max-width: 100%;
    font-size: 0.6875rem;
    font-weight: 500;
    line-height: 1.2;
    padding: 1px 6px;
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    background: transparent;
    color: var(--ink-2);
    white-space: nowrap;
  }

  /* Out of date: the one chip that asks to be seen. Warning colour on its own
     fill, with the icon and the words, so colour is never the only signal.
     web/src/lib/attr-chip-contrast.test.ts holds it to 4.5:1 for the text and
     3:1 for the outline against the row, in both themes. */
  :global(.attr-chip.behind) {
    color: var(--warning);
    background: var(--warning-bg);
    border-color: var(--warning);
    border-width: 1.5px;
    font-size: 0.78125rem;
    font-weight: 700;
    padding: 2px 8px;
  }

  :global(.attr-chip.behind .attr-icon) {
    width: 13px;
    height: 13px;
    stroke-width: 2;
  }

  /* A passed due date: the warning colour on its own fill, bold and outlined,
     with "Overdue" in words. The colours are the Out of date chip's, at the
     other chips' size. */
  :global(.attr-chip.overdue) {
    color: var(--warning);
    background: var(--warning-bg);
    border-color: var(--warning);
    font-weight: 700;
  }

  /* The one chip that wraps: its note sits on a second line by design, so the
     chip needs a line to put it on. Every other chip keeps icon and words on
     one line (#3250). */
  :global(.attr-chip:has(> .pill-note)) {
    flex-wrap: wrap;
  }

  /* "Managed by Forge Dashboard": the app, not the forge, does this merge. */
  :global(.attr-chip .pill-note) {
    font-weight: 400;
    /* On a line of its own inside the chip, so the longest chip stays inside
       its outline at every width instead of running past it. */
    flex: 1 0 100%;
    white-space: normal;
  }

  /* Holds the chip's height while the details are on the way. */
  :global(.attr-chip.held) {
    visibility: hidden;
  }
</style>
