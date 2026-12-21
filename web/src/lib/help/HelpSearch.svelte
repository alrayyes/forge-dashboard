<script lang="ts">
  import type { Snippet } from "svelte";
  import { focusTitleSearchOnSlash } from "#lib/title-search-shortcut.js";
  import { createSearch, type Segment, type SearchRecord } from "./search.ts";

  // The search box at the top of the Help index (#6855). Empty, it shows the
  // index it is given. Typing swaps that for the matching sections, grouped by
  // page. The records are made at build time and the ranking runs here, so a
  // search asks the server for nothing. Until the records arrive the index
  // stays up rather than claiming nothing matched.
  let {
    records,
    children,
  }: { records: readonly SearchRecord[] | null; children: Snippet } = $props();

  let query = $state("");
  let input = $state<HTMLInputElement>();

  const search = $derived(records ? createSearch(records) : null);
  const hits = $derived(search ? search(query) : []);
  const searching = $derived(query.trim() !== "");

  const status = $derived.by(() => {
    if (!searching || !search) return "";
    if (hits.length === 0) return `Nothing matched “${query.trim()}”.`;
    return hits.length === 1 ? "1 page matches" : `${hits.length} pages match`;
  });

  function clear() {
    query = "";
    input?.focus();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Escape" && query !== "") {
      e.preventDefault();
      clear();
    }
  }
</script>

{#snippet marked(
  parts: Segment[],
)}{#each parts as part, i (i)}{#if part.match}<mark>
        {part.text}
      </mark>{:else}{part.text}{/if}{/each}{/snippet}

<div role="search" class="help-search">
  <span class="search-wrap">
    <input
      bind:this={input}
      {@attach (box) => focusTitleSearchOnSlash(document, box)}
      bind:value={query}
      {onkeydown}
      type="text"
      class="box"
      placeholder="Search help"
      aria-label="Search help"
      aria-keyshortcuts="/"
      aria-controls="help-results"
      enterkeyhint="search"
      autocomplete="off"
      spellcheck="false"
    />
    <kbd class="search-hint keyboard-only" aria-hidden="true">/</kbd>
    <button
      type="button"
      class="search-clear"
      aria-label="Clear search"
      onclick={clear}
    >
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path
          d="M4 4l8 8M12 4l-8 8"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
        />
      </svg>
    </button>
  </span>
  <p class={["status", { none: hits.length === 0 && searching }]} role="status">
    {status}
  </p>
</div>

<div id="help-results">
  {#if searching && search}
    {#if hits.length === 0}
      <p>
        <a
          href="/help"
          onclick={(e) => {
            e.preventDefault();
            clear();
          }}
        >
          Browse all pages
        </a>
      </p>
    {:else}
      {#each hits as hit (hit.slug)}
        <h2 class="doc">
          <a href="/help/{hit.slug}">{@render marked(hit.title)}</a>
        </h2>
        <ul class="sections">
          {#each hit.sections as section (section.anchor ?? "")}
            {@const to = `/help/${hit.slug}${section.anchor ? `#${section.anchor}` : ""}`}
            <li>
              {#if section.heading}
                <a class="name" href={to}>
                  {@render marked(section.headingMarked)}
                </a>
                <p class="snippet">{@render marked(section.snippet)}</p>
              {:else}
                <a class="snippet-link" href={to}>
                  <span class="snippet">{@render marked(section.snippet)}</span>
                </a>
              {/if}
            </li>
          {/each}
        </ul>
      {/each}
    {/if}
  {:else}
    {@render children()}
  {/if}
</div>

<style>
  .help-search {
    margin-bottom: 12px;
  }
  .search-wrap {
    position: relative;
    display: flex;
  }
  .box {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 44px;
    box-sizing: border-box;
    padding: 8px 40px 8px 12px;
    font: inherit;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: 6px;
  }
  .search-wrap:has(.box:not(:placeholder-shown)) .search-hint {
    display: none;
  }
  .box::placeholder {
    color: var(--ink-2);
  }
  .status {
    margin: 8px 0 0;
    font-size: var(--text-meta);
    color: var(--ink-2);
  }
  .status:empty {
    display: none;
  }
  .status.none {
    font-size: inherit;
    font-weight: 600;
  }
  h2.doc {
    margin: 18px 0 4px;
    font-size: var(--text-h2);
    line-height: var(--text-heading-leading);
  }
  h2.doc a {
    color: var(--accent-text);
    text-decoration: none;
  }
  h2.doc a:hover {
    text-decoration: underline;
  }
  ul.sections {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .sections li {
    margin: 0;
    padding: 10px 0;
    border-top: 1px solid var(--border);
  }
  .name,
  .snippet-link {
    color: var(--accent-text);
    text-decoration: underline;
  }
  .snippet-link {
    display: block;
    text-decoration: none;
  }
  .snippet-link .snippet {
    color: var(--ink-2);
  }
  .snippet {
    margin: 2px 0 0;
    font-size: var(--text-meta);
    color: var(--ink-2);
  }
  mark {
    background: var(--warning-bg);
    color: var(--ink);
    font-weight: 600;
    border-radius: 2px;
  }
</style>
