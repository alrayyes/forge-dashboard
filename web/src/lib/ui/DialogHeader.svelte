<!--
@component
The header every simple dialog draws (#8320): an h2 on the left, the shared
close X in the top-right corner, and room for more under or beside the
heading. One place owns the heading, the X's markup and where the X sits, so a
new dialog can't skip the class or get the layout wrong. The dialog keeps its
own padding and rule through `class`.

`beside` sits on the heading's row (a state chip); `children` sit under it (a
subtitle, a live note). The X calls `onclose`, or takes an `closeId` for a
caller that wires it by id. `heading` replaces `title` for a heading with an icon.
-->
<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    title,
    heading,
    titleId,
    closeLabel,
    onclose,
    closeId,
    align = "center",
    class: headClass = "",
    titleClass = "",
    closeClass = "",
    beside,
    children,
  }: {
    title?: string;
    // Draws the heading's insides when words alone won't do (an icon).
    heading?: Snippet;
    titleId?: string;
    closeLabel: string;
    onclose?: () => void;
    closeId?: string;
    // Start puts the X level with the heading's first line, for a header
    // that grows tall under it.
    align?: "start" | "center";
    class?: string;
    titleClass?: string;
    closeClass?: string;
    beside?: Snippet;
    children?: Snippet;
  } = $props();
</script>

{#snippet words()}{#if heading}{@render heading()}{:else}{title}{/if}{/snippet}

<div class="dialog-header {headClass}" data-align={align}>
  <div class="dialog-header-main">
    {#if beside}
      <div class="dialog-header-row">
        <h2 id={titleId} class={titleClass}>{@render words()}</h2>
        {@render beside()}
      </div>
    {:else}
      <h2 id={titleId} class={titleClass}>{@render words()}</h2>
    {/if}
    {@render children?.()}
  </div>
  <button
    type="button"
    class="dialog-close {closeClass}"
    id={closeId}
    aria-label={closeLabel}
    onclick={onclose}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  </button>
</div>
