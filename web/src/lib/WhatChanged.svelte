<!--
  What changed between the release the page loaded with and the one now
  served, drawn as one changelog card (#7114). The new release serves its own
  changelog.json, so it is read fresh.
-->
<script lang="ts">
  import "#lib/changelog-card.css";
  import { changesBetween } from "#lib/changelog-range.js";
  import { demoteHeadings } from "#lib/changelog-notes.js";
  import { highlightCode } from "#lib/highlight-dom.js";
  import { renderMarkdown } from "#lib/markdown.js";

  let { from, to }: { from: string; to: string } = $props();

  type Read = { html: string } | { failed: true } | undefined;
  let read = $state<Read>();

  async function load(a: string, b: string): Promise<Read> {
    const res = await fetch("/changelog.json", {
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return { failed: true };
    const { releases = [] } = await res.json();
    const notes = changesBetween(releases, a, b);
    if (notes === null) return { failed: true };
    return {
      html: demoteHeadings(
        await renderMarkdown(notes, { monoReferences: true }),
      ),
    };
  }

  $effect(() => {
    let current = true;
    read = undefined;
    load(from, to)
      .catch((): Read => ({ failed: true }))
      .then((answer) => {
        if (current) read = answer;
      });
    return () => {
      current = false;
    };
  });
</script>

<section class="release what-changed" aria-labelledby="what-changed-title">
  <div class="release-head">
    <h2 id="what-changed-title">{from} to {to}</h2>
  </div>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    class="release-notes"
    role="group"
    aria-label="Changes"
    tabindex="0"
    use:highlightCode
  >
    {#if !read}
      <p role="status">Loading…</p>
    {:else if "failed" in read}
      <p role="status">
        Could not list what changed. <a href="/changelog.html">Changelog</a>
      </p>
    {:else}
      <!-- nosemgrep: svelte-at-html -- renderMarkdown() output only, as on the changelog page: markdown-it with raw HTML narrowed to an allow-list and rebuilt as tokens, the image rule off and non-http(s)/mailto links turned to text -->
      {@html read.html}
    {/if}
  </div>
</section>

<style>
  .what-changed .release-notes {
    max-height: 50vh;
    overflow-y: auto;
  }
  .what-changed .release-notes:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
</style>
