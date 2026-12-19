<script lang="ts">
  import type { Snippet } from "svelte";

  // A link to GitHub that looks like the card's solid button. Same tab: the
  // note that brings the person back lives in this one.
  let {
    href,
    onfollow,
    children,
  }: {
    href: string;
    onfollow: (e: MouseEvent) => void;
    children: Snippet;
  } = $props();
</script>

<p>
  <a
    class="btn btn-primary primary-link"
    {href}
    rel="external"
    onclick={onfollow}
  >
    {@render children()} <span aria-hidden="true">→</span>
  </a>
</p>

<style>
  /* Over the card's own link colour, which would hide the label. */
  p a.primary-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 36px;
    padding: 8px 14px;
    border-radius: 8px;
    background: var(--accent);
    color: var(--accent-ink);
    font-weight: 600;
    text-decoration: none;
  }
  @media (width <= 760px) {
    p a.primary-link {
      box-sizing: border-box;
      width: 100%;
      min-height: var(--tap);
    }
  }
</style>
