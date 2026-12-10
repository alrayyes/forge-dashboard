<!--
@component
The milestone of an issue, as a dashed chip with a flag, apart from the solid
label chips. The name is cut with an ellipsis; a click, a tap or Enter shows
all of it, in place, and does not open the issue. The accessible name always
has the whole of it. No whitespace between nodes: the row's cells expect none.
-->
<script lang="ts">
  let { title }: { title: string } = $props();

  let open = $state(false);
</script>

<button
  type="button"
  class={open ? "milestone-chip open" : "milestone-chip"}
  aria-label="Milestone: {title}"
  aria-expanded={open}
  onclick={() => (open = !open)}
>
  <svg
    viewBox="0 0 16 16"
    class="milestone-flag"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M3.5 14V2.5M3.5 3h8.5l-2 3 2 3H3.5" />
  </svg><span class="milestone-name">{title}</span>
</button>

<style>
  /* Above the title's stretched-link overlay, like the label chips. At least
     24px high, for the target size minimum (WCAG 2.2, 2.5.8). */
  :global(.milestone-chip):where(*) {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 24px;
    max-width: min(240px, 100%);
    box-sizing: border-box;
    font-family: inherit;
    font-size: 0.65625rem;
    color: var(--ink-2);
    background: none;
    border: 1px dashed var(--ink-3);
    border-radius: 999px;
    padding: 1px 7px;
    flex: none;
    cursor: pointer;
  }
  :global(.milestone-chip.open):where(*) {
    max-width: 100%;
  }
  :global(.milestone-chip:focus-visible):where(*) {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  :global(.milestone-flag):where(*) {
    width: 11px;
    height: 11px;
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  :global(.milestone-name):where(*) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  :global(.milestone-chip.open .milestone-name):where(*) {
    white-space: normal;
    overflow-wrap: anywhere;
    text-align: left;
  }
  @media (max-width: 600px) {
    :global(.milestone-chip):where(*) {
      max-width: min(200px, 100%);
    }
    :global(.milestone-chip.open):where(*) {
      max-width: 100%;
    }
  }
</style>
