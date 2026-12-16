<!--
@component
An issue's state as a shape, so it never rests on colour alone: an amber half
circle for in progress, a green ring with a dot for open, a purple ring with a
check for closed. The milestone dialog draws it on each heading and each row.
-->
<script lang="ts">
  let { state }: { state: "progress" | "open" | "closed" } = $props();
</script>

<svg
  class="ms-state-icon"
  data-state={state}
  viewBox="0 0 16 16"
  aria-hidden="true"
  focusable="false"
>
  <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" />
  {#if state === "progress"}
    <path d="M8 2a6 6 0 0 1 0 12z" fill="currentColor" stroke="none" />
  {:else if state === "open"}
    <circle cx="8" cy="8" r="1.75" fill="currentColor" stroke="none" />
  {:else}
    <path d="m5.5 8 1.8 1.8L10.8 6.3" fill="none" stroke="currentColor" />
  {/if}
</svg>

<style>
  .ms-state-icon {
    flex: none;
    width: 16px;
    height: 16px;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .ms-state-icon[data-state="progress"] {
    color: var(--warning);
  }
  .ms-state-icon[data-state="open"] {
    color: var(--good);
  }
  .ms-state-icon[data-state="closed"] {
    color: var(--merged);
  }
</style>
