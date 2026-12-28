<script lang="ts">
  import type { DocHeading } from "./docs.ts";

  // "On this page": a list beside the text on a wide screen, and a closed bar
  // under the title below that. Only one of the two is ever displayed.
  // Nothing is drawn for a page with no headings, so no empty box shows.
  let { headings }: { headings: DocHeading[] } = $props();
  const shown = $derived(headings.filter((h) => h.level <= 3));
</script>

{#if shown.length > 0}
  {#snippet list()}
    <ul>
      {#each shown as heading (heading.id)}
        <li class={{ sub: heading.level === 3 }}>
          <a href="#{heading.id}">{heading.text}</a>
        </li>
      {/each}
    </ul>
  {/snippet}

  <nav class="side" aria-label="On this page">
    <p class="label">On this page</p>
    {@render list()}
  </nav>

  <details class="bar">
    <summary>On this page</summary>
    <nav aria-label="On this page">{@render list()}</nav>
  </details>
{/if}

<style>
  .label {
    margin: 0 0 6px;
    color: var(--ink);
    font-weight: 600;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    font-size: var(--text-meta);
  }
  li.sub {
    padding-left: 14px;
  }
  a {
    display: block;
    padding: 4px 0;
    color: var(--ink);
  }
  summary {
    min-height: 44px;
    line-height: 44px;
    padding: 0 14px;
    color: var(--ink);
    cursor: pointer;
  }
  .bar {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  .bar nav {
    padding: 0 14px 10px;
  }
  .side {
    display: none;
  }
  /* The same width TextPage.svelte moves the outline beside the text at. */
  @media (min-width: 1000px) {
    .side {
      display: block;
    }
    .bar {
      display: none;
    }
  }
</style>
