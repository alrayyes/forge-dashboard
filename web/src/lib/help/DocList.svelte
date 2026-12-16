<script lang="ts">
  import type { UserDoc } from "./docs-list.ts";

  // A list of Help pages. A description goes under the title only when asked
  // for: the index shows titles alone.
  let {
    docs,
    describe = false,
  }: { docs: readonly UserDoc[]; describe?: boolean } = $props();
</script>

<ul class="doc-list">
  {#each docs as doc (doc.slug)}
    <li>
      <a href="/help/{doc.slug}">
        <span class="words">
          <span class="name">{doc.title}</span>
          {#if describe}<span class="about">{doc.description}</span>{/if}
        </span>
        <span aria-hidden="true">→</span>
      </a>
    </li>
  {/each}
</ul>

<style>
  /* Sizes come from the text page's tokens, around it. */
  ul.doc-list {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  ul.doc-list li {
    margin: 0;
  }
  li + li {
    border-top: 1px solid var(--border);
  }
  .doc-list a {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    min-height: 44px;
    padding: 10px 0;
    text-decoration: none;
  }
  .words {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .name {
    color: var(--accent-text);
    text-decoration: underline;
  }
  .about {
    color: var(--ink-2);
  }
</style>
