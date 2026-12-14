<script lang="ts">
  import type { UserDoc } from "./docs-list.ts";

  let { previous, next }: { previous?: UserDoc; next?: UserDoc } = $props();
</script>

<nav class="pager" aria-label="More help pages">
  {#if previous}
    <a href="/help/{previous.slug}" rel="prev">
      <span aria-hidden="true">←</span> Previous: {previous.title}
    </a>
  {/if}
  {#if next}
    <a class="next" href="/help/{next.slug}" rel="next">
      Next: {next.title} <span aria-hidden="true">→</span>
    </a>
  {/if}
</nav>

<style>
  .pager {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 10px;
    margin-top: 16px;
  }
  a {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    color: var(--ink);
  }
  .next {
    margin-left: auto;
  }
  @media (max-width: 600px) {
    .pager {
      flex-direction: column;
    }
    .next {
      margin-left: 0;
    }
  }
</style>
