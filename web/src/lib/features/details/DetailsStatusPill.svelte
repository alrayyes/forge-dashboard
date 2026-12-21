<script lang="ts">
  // The state pill of the details dialog: the status menu where the state can
  // be changed (#7278), else the chip the row drew, else one worded from the
  // details. The header draws it on one column and the Status section of the
  // right column draws it on two (#6179), never both at once.
  import type { Snippet } from "svelte";
  import AttrChip from "#lib/ui/AttrChip.svelte";
  import { adopt, STATE_WORDS } from "./header.js";
  import StateMenuPill from "./StateMenu.svelte";
  import type { StateMenu } from "#lib/issue-dialog-actions.js";

  let {
    chip,
    stateWord,
    stateMenu,
    mergedGlyph,
  }: {
    // The chip the row drew; absent for an item the board does not list.
    chip?: HTMLElement;
    // null: the row drew its own chip; "": held at the chip's height.
    stateWord: string | null;
    // Takes the status chip's place where the state can be changed.
    stateMenu?: StateMenu | null;
    mergedGlyph: Snippet;
  } = $props();
</script>

{#if stateMenu}
  <div class="details-status"><StateMenuPill menu={stateMenu} /></div>
{/if}
{#if chip}
  <!-- Hidden under the menu, never removed: its chips are pruned once
    they leave the page. -->
  <div
    class="details-status"
    hidden={!!stateMenu && !stateMenu.alongside}
    {@attach adopt(chip)}
  ></div>
{:else if !stateMenu && stateWord !== null}
  <div class="details-status">
    <div
      class="details-state"
      role={stateWord ? "group" : undefined}
      aria-label={stateWord ? "Status" : undefined}
      aria-hidden={stateWord ? undefined : true}
    >
      <AttrChip
        name={stateWord === STATE_WORDS.merged
          ? "merged-pill"
          : !stateWord
            ? "held"
            : undefined}
        label={stateWord || "Open"}
        glyph={stateWord === STATE_WORDS.merged ? mergedGlyph : undefined}
      />
    </div>
  </div>
{/if}

<style>
  .details-status {
    margin: 0;
  }
  .details-status :global(.details-state) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--pill-gap);
  }
</style>
