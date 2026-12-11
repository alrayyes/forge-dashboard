<script lang="ts">
  import type { Snippet } from "svelte";
  import LegalBackLink from "#lib/LegalBackLink.svelte";

  // One layout and one set of reading tokens for the pages that are mostly
  // prose: Disclaimer, Privacy and, next, Help. A page passes its words and
  // nothing about their size, so the pages cannot drift apart. The sizes
  // live here and nowhere else (text-page.test.ts fails if a page sets its
  // own). #6166
  let {
    title,
    updated,
    children,
  }: {
    title: string;
    /** ISO date (YYYY-MM-DD) the page text last changed. */
    updated: string;
    children: Snippet;
  } = $props();
</script>

<div class="legal-wrap">
  <LegalBackLink />
  <div class="legal-header">
    <h1>{title}</h1>
    <p class="updated">
      Last updated <time datetime={updated}>{updated}</time>
    </p>
  </div>

  <div class="legal-body text-page">
    {@render children()}
  </div>
</div>

<style>
  .legal-wrap {
    --text-body: 1rem;
    --text-leading: 1.6;
    --text-measure: 68ch;
    --text-h1: 1.75rem;
    --text-h2: 1.3125rem;
    --text-h3: 1.09375rem;
    --text-code: 0.875rem;
    --text-code-leading: 1.55;
    --text-table: 0.9375rem;
    --text-cell-pad: 9px 14px;
    --text-callout-accent: 4px;
    max-width: 720px;
    margin: 0 auto;
    padding: 28px 0 64px;
  }
  @media (max-width: 600px) {
    .legal-wrap {
      --text-h1: 1.5rem;
      --text-h2: 1.1875rem;
      --text-h3: 1.0625rem;
    }
  }
  .legal-header {
    margin-bottom: 22px;
  }
  .legal-header h1 {
    font-size: var(--text-h1);
    margin: 0;
  }
  .updated {
    margin: 4px 0 0;
    color: var(--ink-2);
    font-size: 0.875rem;
  }
  .legal-body {
    max-width: var(--text-measure);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    padding: 18px 22px 20px;
    font-size: var(--text-body);
    color: var(--ink-2);
    line-height: var(--text-leading);
    text-align: left;
  }
  .legal-body :global(h2) {
    font-size: var(--text-h2);
    color: var(--ink);
    margin: 24px 0 8px;
    line-height: 1.3;
  }
  .legal-body :global(h3) {
    font-size: var(--text-h3);
    color: var(--ink);
    margin: 18px 0 6px;
    line-height: 1.3;
  }
  .legal-body :global(h2:first-child) {
    margin-top: 0;
  }
  .legal-body :global(p) {
    margin: 0 0 12px;
  }
  .legal-body :global(ul),
  .legal-body :global(ol) {
    margin: 0 0 12px;
    padding-left: 22px;
  }
  .legal-body :global(li) {
    margin-bottom: 4px;
  }
  .legal-body :global(a) {
    color: var(--accent-text);
  }
  .legal-body :global(code),
  .legal-body :global(pre),
  .legal-body :global(.mono) {
    font-size: var(--text-code);
    line-height: var(--text-code-leading);
  }
  .legal-body :global(pre) {
    overflow-x: auto;
    background: var(--surface-sunken);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 10px 14px;
    margin: 0 0 12px;
  }
  .legal-body :global(table) {
    border-collapse: collapse;
    font-size: var(--text-table);
    margin: 0 0 12px;
  }
  .legal-body :global(th),
  .legal-body :global(td) {
    padding: var(--text-cell-pad);
    border: 1px solid var(--border);
    text-align: left;
  }
  .legal-body :global(.callout) {
    background: var(--accent-tint);
    border-left: var(--text-callout-accent) solid var(--accent);
    border-radius: 4px;
    padding: 10px 14px;
    margin: 0 0 12px;
    color: var(--ink);
  }
</style>
