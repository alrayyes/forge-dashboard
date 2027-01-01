<script lang="ts">
  import type { Snippet } from "svelte";

  // The one ⓘ (#5883): a button that opens a short explanation of what the
  // reader is looking at. It opens on click, tap, Enter or Space, never on
  // hover, and the explanation is announced when it opens. Nothing else in
  // the app draws this mark; a status, a warning or a link to docs uses
  // another one. A short name for an icon-only control is a label, not this.
  let {
    label,
    align = "start",
    children,
  }: {
    // What it explains, as the button's accessible name ("About rebase bots").
    label: string;
    // Which edge of the button the explanation lines up with. A button near
    // the right edge of the page says "end" so the text stays on screen.
    align?: "start" | "end";
    // The explanation, plain text.
    children: Snippet;
  } = $props();

  let open = $state(false);
  let root: HTMLSpanElement | undefined = $state();
  let trigger: HTMLButtonElement | undefined = $state();

  // Only while it is open: a press anywhere outside closes it, and Escape
  // closes it with focus back on the button.
  $effect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (root && !root.contains(e.target as Node)) open = false;
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      open = false;
      trigger?.focus();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  });
</script>

<span class="info" bind:this={root}>
  <button
    type="button"
    class="info-button"
    aria-label={label}
    aria-expanded={open}
    bind:this={trigger}
    onclick={() => (open = !open)}
  >
    <span aria-hidden="true">ⓘ</span>
  </button>
  <!-- Always in the page, so filling it is what a screen reader announces. -->
  <span class={["info-text", { end: align === "end" }]} role="status">
    {#if open}{@render children()}{/if}
  </span>
</span>

<style>
  .info {
    position: relative;
    display: inline-flex;
  }
  .info-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 24px;
    min-height: 24px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--ink-2);
    font: inherit;
    cursor: pointer;
  }
  .info-button:hover,
  .info-button:focus-visible,
  .info-button[aria-expanded="true"] {
    color: var(--ink);
  }
  .info-text {
    position: absolute;
    z-index: 10;
    inset-block-start: 100%;
    inset-inline-start: 0;
    inline-size: max-content;
    max-inline-size: min(16rem, 80vw);
    padding: 8px 10px;
    border: 1px solid var(--control-border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--ink);
    font-size: 0.8125rem;
    font-weight: 400;
    line-height: 1.4;
    text-align: start;
    white-space: normal;
  }
  /* Empty, it stays in the accessibility tree so filling it is announced, but
     draws nothing: display:none would make the text arrive with the node. */
  .info-text:empty {
    inline-size: 1px;
    block-size: 1px;
    padding: 0;
    border: 0;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .info-text.end {
    inset-inline-start: auto;
    inset-inline-end: 0;
  }
  /* The app's phone rule: 44px targets up to 760px. */
  @media (width <= 760px) {
    .info-button {
      min-width: 44px;
      min-height: 44px;
    }
  }
</style>
