<script lang="ts">
  // The chips for what is filtered, on a phone (#828): the controls are in the
  // Filters sheet there, so each chip names one filter and removes it.
  import type { Attachment } from "svelte/attachments";
  import { avatarSrc } from "#lib/ui/avatar.js";
  import { type PickChoice, pickImageNode } from "#lib/label-filter.js";
  import { uniqueKeys } from "#lib/ui/unique-keys.js";
  import type { FilterChip } from "./active-filters.js";

  let { chips }: { chips: FilterChip[] } = $props();

  const keys = $derived(uniqueKeys(chips.map((chip) => chip.label)));

  // The picture is the same DOM the pick controls draw, so it leads the button.
  function picture(choice: PickChoice | undefined): Attachment {
    return (button) => {
      const image = choice ? pickImageNode(choice, avatarSrc) : null;
      if (image) button.prepend(image);
      return () => image?.remove();
    };
  }
</script>

<div
  class="active-filters"
  id="active-filters"
  role="group"
  aria-label="Active filters"
  hidden={chips.length === 0}
>
  {#each chips as chip, i (keys[i])}
    <button
      type="button"
      class="filter-chip"
      aria-label={`Remove filter: ${chip.label}`}
      onclick={() => chip.clear()}
      {@attach picture(chip.choice)}
    >
      <span class="filter-chip-label">{chip.label}</span><span
        class="filter-chip-x"
        aria-hidden="true"
      >
        ×
      </span>
    </button>
  {/each}
</div>

<style>
  /* :global(...):where(*), as in features/rows/AuthorAndTimes.svelte. Only a
     phone, or a short window held sideways (#3406), draws the chips. */
  :global(.active-filters):where(*) {
    display: none;
  }
  /* The picture is not Svelte's, so the whole selector is global. */
  :global(.filter-chip .pick-image) {
    margin-right: -2px;
  }
  @media (width <= 760px), (max-height: 440px) and (orientation: landscape) {
    :global(.active-filters):where(*) {
      order: 2;
      display: flex;
      flex-wrap: nowrap;
      gap: 8px;
      /* The strip scrolls; it must not push the page wider than the window
         when the chips add up to more than the width. */
      min-width: 0;
      max-width: 100%;
      overflow-x: auto;
      scrollbar-width: none;
    }
    :global(.active-filters):where(*)[hidden] {
      display: none;
    }
    :global(.filter-chip):where(*) {
      flex: none;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-height: 44px;
      padding: 0 14px;
      font-family: inherit;
      font-size: 0.8125rem;
      border: 1px solid var(--accent);
      border-radius: 999px;
      background: transparent;
      color: var(--ink);
      cursor: pointer;
    }
    :global(.filter-chip):where(*):focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }
  }
  @media (max-height: 440px) and (orientation: landscape) {
    :global(.active-filters):where(*) {
      flex: 0 0 100%;
    }
  }
</style>
