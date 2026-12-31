<script lang="ts">
  import type { Snippet } from "svelte";

  // Holds the place of something that is still being read, or that turned out
  // to have nothing to draw, so what sits below does not move (#8453). The
  // children are a stand-in shaped like the loaded content. While loading it
  // is drawn as a placeholder, but only after a short wait, so a fast answer
  // flashes nothing. Otherwise it is invisible and the message sits on top.
  let {
    loading,
    message,
    children,
  }: { loading: boolean; message?: Snippet; children: Snippet } = $props();
</script>

{#if loading}
  <div
    class="reserved reveal"
    data-testid="list-skeleton"
    aria-hidden="true"
    inert
  >
    {@render children()}
  </div>
{:else}
  <div class="held">
    <div class="reserved blank" aria-hidden="true" inert>
      {@render children()}
    </div>
    <div class="message">{@render message?.()}</div>
  </div>
{/if}

<style>
  /* Its children's margins must count towards its height, as the loaded
     content's do towards the card's. */
  .reserved {
    display: flow-root;
  }
  /* 200ms, as FIRST_REFRESH_SHOW_DELAY_MS. The space is taken from the first
     frame; only the paint waits. */
  .reveal {
    visibility: hidden;
    animation: reveal 0s 0.2s forwards;
  }
  @keyframes reveal {
    to {
      visibility: visible;
    }
  }
  .blank {
    visibility: hidden;
  }
  .held {
    position: relative;
  }
  .message {
    position: absolute;
    inset: 0 0 auto;
  }
  /* A word that is not known yet keeps its size and shows as a bar. */
  .reserved :global(.ph) {
    color: transparent;
    background: var(--neutral-bg);
    border-radius: 4px;
  }
  /* A chart's plot, or a bar in its track. */
  .reserved :global(.ph-block) {
    height: 100%;
  }
</style>
