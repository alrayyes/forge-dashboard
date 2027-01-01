<script lang="ts">
  import type { Snippet } from "svelte";
  import LegalBackLink from "#lib/shell/LegalBackLink.svelte";

  // One layout and one set of reading tokens for the pages that are mostly
  // prose: Disclaimer, Privacy and Help. A page passes its words and
  // nothing about their size, so the pages cannot drift apart. The sizes
  // live here and nowhere else (text-page.test.ts fails if a page sets its
  // own). #6166
  let {
    title,
    updated,
    titleId,
    crumbs,
    outline,
    after,
    children,
  }: {
    title: string;
    /** ISO date (YYYY-MM-DD) the page text last changed; the legal pages. */
    updated?: string;
    /** The anchor the h1 answers to. */
    titleId?: string;
    /** Takes the back link's place above the title. */
    crumbs?: Snippet;
    /** "On this page": beside the text when wide, under the title when not. */
    outline?: Snippet;
    /** Below the card. */
    after?: Snippet;
    children: Snippet;
  } = $props();
</script>

<div class={["legal-wrap", { outlined: outline }]}>
  {#if crumbs}
    {@render crumbs()}
  {:else}
    <LegalBackLink />
  {/if}
  <div class="legal-header">
    <h1 id={titleId}>{title}</h1>
    {#if updated}
      <p class="updated">
        Last updated <time datetime={updated}>{updated}</time>
      </p>
    {/if}
  </div>

  <div class="text-columns">
    {#if outline}
      <div class="text-outline">{@render outline()}</div>
    {/if}
    <div class="text-main">
      <div class="legal-body text-page">
        {@render children()}
      </div>
      {@render after?.()}
    </div>
  </div>
</div>

<style>
  .legal-wrap {
    --text-body: 1rem;
    --text-leading: 1.6;
    --text-measure: 68ch;
    --text-meta: 0.875rem;
    --text-heading-leading: 1.3;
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
    overflow-wrap: anywhere;
  }
  @media (max-width: 600px) {
    .legal-wrap {
      --text-h1: 1.5rem;
      --text-h2: 1.1875rem;
      --text-h3: 1.0625rem;
    }
  }
  .text-main {
    min-width: 0;
    max-width: calc(var(--text-measure) + 40px);
  }
  .text-outline {
    margin-bottom: 14px;
  }
  @media (min-width: 1000px) {
    .legal-wrap.outlined {
      /* The text card, the gap and the outline, so the three sit centred. */
      max-width: min(960px, calc(var(--text-measure) + 40px + 32px + 220px));
    }
    .outlined .text-columns {
      display: flex;
      align-items: flex-start;
      gap: 32px;
    }
    .outlined .text-main {
      flex: 1;
    }
    .outlined .text-outline {
      order: 1;
      width: 220px;
      flex: none;
      position: sticky;
      top: 16px;
      max-height: calc(100vh - 32px);
      overflow-y: auto;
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
    font-size: var(--text-meta);
  }
  .legal-body {
    /* The cap is on the text column: the card adds its side padding (20px a
       side) to the 68ch, so a line holds about 68 characters and the card is
       no wider than the other narrow pages. */
    max-width: calc(var(--text-measure) + 40px);
    overflow-wrap: anywhere;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    padding: 18px 20px 20px;
    font-size: var(--text-body);
    color: var(--ink-2);
    line-height: var(--text-leading);
    text-align: left;
  }
  .legal-body :global(h2) {
    font-size: var(--text-h2);
    color: var(--ink);
    margin: 24px 0 8px;
    line-height: var(--text-heading-leading);
  }
  .legal-body :global(h3) {
    font-size: var(--text-h3);
    color: var(--ink);
    margin: 18px 0 6px;
    line-height: var(--text-heading-leading);
  }
  .legal-body :global(h4) {
    font-size: var(--text-body);
    color: var(--ink);
    margin: 14px 0 4px;
    line-height: var(--text-heading-leading);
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
  /* Prose set as preformatted text, such as the licence: it wraps instead of
     scrolling sideways. */
  .legal-body :global(pre.wrap) {
    white-space: pre-wrap;
  }
  .legal-body :global(table) {
    border-collapse: collapse;
    font-size: var(--text-table);
    margin: 0 0 12px;
  }
  .legal-body :global(.doc-scroll) {
    overflow-x: auto;
    margin: 0 0 12px;
    /* Words stay whole in a table: it scrolls instead. */
    overflow-wrap: normal;
  }
  .legal-body :global(.doc-scroll table) {
    margin: 0;
  }
  .legal-body :global(.doc-scroll td) {
    min-width: 12ch;
    vertical-align: top;
  }
  /* A Help picture comes as a light and a dark file. The system theme picks
     one unless the in-app switch says otherwise, as the rest of the page does. */
  .legal-body :global(.help-pic) {
    display: block;
    max-width: 100%;
    height: auto;
    margin: 0 0 12px;
    border: 1px solid var(--border);
    border-radius: 6px;
  }
  .legal-body :global(.help-pic-dark) {
    display: none;
  }
  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"]))
      .legal-body
      :global(.help-pic-light) {
      display: none;
    }
    :global(:root:not([data-theme="light"]))
      .legal-body
      :global(.help-pic-dark) {
      display: block;
    }
  }
  :global(:root[data-theme="dark"]) .legal-body :global(.help-pic-light) {
    display: none;
  }
  :global(:root[data-theme="dark"]) .legal-body :global(.help-pic-dark) {
    display: block;
  }
  .legal-body :global(.callout > :last-child) {
    margin-bottom: 0;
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
