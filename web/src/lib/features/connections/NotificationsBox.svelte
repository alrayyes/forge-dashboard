<!--
@component
A bordered note inside a forge's card about its notifications: what could be
shown under Needs you, or why nothing is (#8763).
-->
<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    title,
    level = 3,
    children,
  }: {
    title: string;
    // The heading level that follows the card's own.
    level?: 3 | 4;
    children: Snippet;
  } = $props();
</script>

<div class="notifications-box">
  <!-- Two tags, not svelte:element: that adds runtime to every first load. -->
  {#if level === 3}
    <h3 class="title">{title}</h3>
  {:else}
    <h4 class="title">{title}</h4>
  {/if}
  {@render children()}
</div>

<style>
  .notifications-box {
    margin-top: 12px;
    padding: 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  .title {
    margin: 0;
    font-size: 0.875rem;
    color: var(--ink);
  }
  .notifications-box > :global(p),
  .notifications-box > :global(ol),
  .notifications-box > :global(a.btn) {
    margin: 8px 0 0;
  }
  /* Inline, a button-styled link's padding covers the text above it. */
  .notifications-box :global(a.btn) {
    display: inline-flex;
    align-items: center;
  }
</style>
