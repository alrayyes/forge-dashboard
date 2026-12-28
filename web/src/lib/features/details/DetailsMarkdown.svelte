<script lang="ts">
  import { fromAction } from "svelte/attachments";
  // Markdown the dialog rendered to safe HTML (#5182): a description, release
  // notes or a comment. The `html` is what renderMarkdown() made of it.
  import { imageFallback } from "#lib/image-fallback.js";
  import { highlightCode } from "#lib/highlight-dom.js";
  import { patchHtml } from "#lib/patch-html.js";

  let { html }: { html: string } = $props();
</script>

<!-- nosemgrep: svelte-at-html -- patchHtml sets only renderMarkdown() output: markdown-it with raw HTML narrowed to an allow-list and rebuilt as tokens (no attribute but a checked href survives), images only through the server proxy and non-http(s)/mailto links turned to text, never raw forge text -->
<div
  class="markdown"
  {@attach fromAction(imageFallback)}
  {@attach fromAction(patchHtml, () => html)}
  {@attach fromAction(highlightCode)}
></div>

<style>
  .markdown :global(a) {
    color: var(--accent);
    overflow-wrap: anywhere;
  }
  .markdown :global(img.md-image) {
    display: block;
    max-width: 100%;
    /* A tall image is capped; opening it in the viewer is the way to see
       the rest (#3468). */
    max-height: min(480px, 70vh);
    width: auto;
    height: auto;
    object-fit: contain;
    border: 1px solid var(--border);
    border-radius: 6px;
  }
  /* Holds the space until the bytes arrive, so the text doesn't jump. */
  .markdown :global(img.md-image:not(.md-image-loaded)) {
    min-height: 160px;
    min-width: 160px;
    background: linear-gradient(
      90deg,
      var(--border) 25%,
      var(--surface-2, var(--border)) 50%,
      var(--border) 75%
    );
    background-size: 200% 100%;
    animation: md-image-skeleton 1.4s linear infinite;
  }
  @keyframes md-image-skeleton {
    to {
      background-position: -200% 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .markdown :global(img.md-image:not(.md-image-loaded)) {
      animation: none;
    }
  }
  .markdown :global(a:has(> img.md-image)) {
    cursor: zoom-in;
  }
  /* A capped image needs a visible way to open it: touch has no cursor. */
  .markdown :global(button.md-expand) {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    min-width: 44px;
    margin: 6px 0 12px;
    padding: 0 16px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--accent);
    font: inherit;
    cursor: pointer;
  }
  .markdown :global(button.md-expand:hover) {
    background: var(--surface-2, var(--border));
  }
  .markdown :global(button.md-expand:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .markdown :global(.md-expand-alt) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .markdown :global(.md-image-missing) {
    color: var(--ink-2);
    font-style: italic;
  }
  .markdown {
    font-size: 0.84375rem;
    line-height: 1.5;
    overflow-wrap: anywhere;
    min-width: 0;
  }
  /* Prose stays readable however wide the dialog is: at most 80 characters a
     line (WCAG 1.4.8). Code, tables and images keep the full width. */
  .markdown :global(:is(p, li, blockquote):not(:has(img, pre, table))) {
    max-width: 65ch;
  }
  .markdown :global(> :first-child) {
    margin-top: 0;
  }
  .markdown :global(> :last-child) {
    margin-bottom: 0;
  }
  /* By the level written, not the tag it moved down to (#6184). */
  .markdown :global(.md-h1),
  .markdown :global(.md-h2),
  .markdown :global(.md-h3),
  .markdown :global(.md-h4) {
    font-size: 0.875rem;
    margin: 14px 0 6px;
  }
  .markdown :global(.md-h5) {
    font-size: 0.83em;
    margin: 1.67em 0;
  }
  .markdown :global(.md-h6) {
    font-size: 0.67em;
    margin: 2.33em 0;
  }
  /* The tags a bot's description is written in (#4241). */
  .markdown :global(summary) {
    cursor: pointer;
  }
  .markdown :global(details) {
    margin: 8px 0;
  }
  .markdown :global(blockquote) {
    margin: 8px 0;
    padding-left: 12px;
    border-left: 3px solid var(--border);
  }
  .markdown :global(pre) {
    overflow-x: auto;
    padding: 10px;
    border-radius: 8px;
    background: var(--surface-sunken);
    border: 1px solid var(--border);
  }
  .markdown :global(pre:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .markdown :global(code) {
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 0.78125rem;
  }
  .markdown :global(table) {
    display: block;
    overflow-x: auto;
    border-collapse: collapse;
  }
  .markdown :global(th),
  .markdown :global(td) {
    border: 1px solid var(--border);
    padding: 4px 8px;
  }
  .markdown :global(li.task-list-item) {
    list-style: none;
    margin-left: -1.25em;
  }
  .markdown :global(label.task) {
    /* Block, not flex: inline children (code, em, a) must flow as text. The
       box hangs in the left padding so wrapped lines align with the text. */
    display: block;
    padding-left: 20px;
    text-indent: -20px;
    color: inherit;
  }
  .markdown :global(label.task input) {
    display: inline-block;
    box-sizing: border-box;
    margin: 0 6px 0 0;
    vertical-align: -2px;
    text-indent: 0;
    /* A disabled native box is pale in both colour schemes: draw our own. */
    appearance: none;
    width: 14px;
    height: 14px;
    border: 1.5px solid var(--ink-2);
    border-radius: 3px;
    background: transparent;
  }
  .markdown :global(label.task input) {
    position: relative;
    /* The tick is white on the accent; the accent is light in the dark scheme,
       so the tick is dark there. */
    --tick: #fff;
  }
  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"]))
      .markdown
      :global(label.task input) {
      --tick: #06181a;
    }
  }
  :global(:root[data-theme="dark"]) .markdown :global(label.task input) {
    --tick: #06181a;
  }
  .markdown :global(label.task input:checked) {
    background: var(--accent);
    border-color: var(--accent);
  }
  /* Drawn with borders, not an image, so the image policy needs no data: URL. */
  .markdown :global(label.task input:checked::before) {
    content: "";
    position: absolute;
    left: 3.5px;
    top: 0.5px;
    width: 3px;
    height: 6.5px;
    border: solid var(--tick);
    border-width: 0 1.8px 1.8px 0;
    transform: rotate(45deg);
  }
  /* Forced colours drop our fills and the fixed-colour tick, so a checked box
     would look empty: hand the control back to the browser. */
  @media (forced-colors: active) {
    .markdown :global(label.task input),
    .markdown :global(label.task input:checked) {
      appearance: auto;
      background: none;
      border: 0;
    }
    .markdown :global(label.task input:checked::before) {
      content: none;
    }
  }
  .markdown :global(blockquote) {
    margin: 8px 0;
    padding-left: 12px;
    border-left: 3px solid var(--border-strong);
    color: var(--ink-2);
  }
</style>
