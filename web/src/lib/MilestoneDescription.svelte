<script lang="ts">
  // A milestone's description under the dialog's repository line. It is the
  // forge's untrusted text, so it is only ever shown as text. Cut to three
  // lines until Show more, which is offered only when something is cut off.
  let { text, others = 0 }: { text: string; others?: number } = $props();

  let open = $state(false);
  let cut = $state(false);

  // Measured while clamped. Reading `text` and `open` here measures again for
  // a new text, on closing, and the observer for a new width. A text that
  // changed while open is so measured once it is clamped again.
  function measure(el: HTMLElement) {
    void text;
    if (open) return;
    const watch = new ResizeObserver(() => {
      cut = el.scrollHeight > el.clientHeight + 1;
    });
    watch.observe(el);
    return () => watch.disconnect();
  }
</script>

<div class="ms-about">
  <!-- Opened, a long one scrolls in its own box, which the keyboard reaches. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <p
    class="ms-about-text"
    class:open
    id="ms-about"
    role={open ? "region" : undefined}
    aria-label={open ? "Milestone description" : undefined}
    tabindex={open ? 0 : undefined}
    {@attach measure}
  >
    {text}
  </p>
  {#if cut}
    <button
      type="button"
      class="ms-about-more"
      aria-expanded={open}
      aria-controls="ms-about"
      onclick={() => (open = !open)}
    >
      {open ? "Show less" : "Show more"}
    </button>
  {/if}
  {#if others > 0}
    <p class="ms-about-others">and {others} more, different</p>
  {/if}
</div>

<style>
  .ms-about {
    margin: 8px 0 0;
    font-size: 0.8125rem;
    line-height: 1.5;
  }
  .ms-about-text {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    overflow: hidden;
    margin: 0;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
  .ms-about-text.open {
    display: block;
    max-height: min(30vh, 14rem);
    overflow-y: auto;
  }
  .ms-about-more {
    padding: 2px 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .ms-about-others {
    margin: 2px 0 0;
    color: var(--ink-2);
  }
  @media (width <= 760px) {
    .ms-about-more {
      min-height: 44px;
    }
  }
</style>
