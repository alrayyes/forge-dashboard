<script lang="ts">
  // The details dialog's description, or a release's notes (#5182): the text,
  // the note that it is empty or was cut, and the reactions on it. A bot's text
  // sits behind a summary titled "Generated description" (#7284).
  import type { Schema } from "#lib/data/api.js";
  import DetailsMarkdown from "./DetailsMarkdown.svelte";
  import DetailsReactions from "./DetailsReactions.svelte";
  import DetailsSection from "./DetailsSection.svelte";

  let {
    heading,
    emptyNote,
    scope,
    body,
    html,
    collapsed,
    forgeLabel,
    shown = $bindable(),
  }: {
    heading: string;
    emptyNote: string;
    // The reactions' scope, so two lists never share a key.
    scope: string;
    // Everything is drawn as markdown, so `format` is not read.
    body: Omit<Schema<"DetailsBody">, "format">;
    html: string;
    collapsed: boolean;
    forgeLabel: string;
    shown: string | null;
  } = $props();

  // A text that opens with the section's own name would print it twice (#7285).
  const rest = $derived(
    html.replace(
      new RegExp(`^\\s*<(h[1-6])[^>]*>\\s*${heading}\\s*:?\\s*</\\1>\\s*`, "i"),
      "",
    ),
  );
  const empty = $derived(
    body.text.trim() === "" || (html !== "" && rest === ""),
  );
  // The fold's summary names the section, so the heading is not drawn above it.
  const foldedBot = $derived(collapsed && !empty);
</script>

<DetailsSection heading={foldedBot ? undefined : heading}>
  {#if empty}
    <p class="details-note">{emptyNote}</p>
  {:else if collapsed}
    <details class="details-collapsed">
      <summary>
        <span class="details-chevron" aria-hidden="true"></span>
        <span class="details-summary-label">Generated description</span>
      </summary>
      <DetailsMarkdown html={rest} />
    </details>
  {:else}
    <DetailsMarkdown html={rest} />
  {/if}
  {#if body.truncated}
    <p class="details-note">
      Cut at 20,000 characters. The rest is on {forgeLabel}.
    </p>
  {/if}
  <DetailsReactions reactions={body.reactions} {scope} bind:shown />
</DetailsSection>

<style>
  /* A section row like the Related band's head: a chevron, then the name in
     small uppercase (#7284). The native marker is replaced by the chevron. */
  .details-collapsed summary {
    display: flex;
    align-items: center;
    gap: 8px;
    list-style: none;
    cursor: pointer;
    font-size: 0.6875rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--ink-2);
    /* 24px tall (2.5.8). The margin gives back what the height took. */
    min-height: 24px;
    margin-bottom: 2px;
  }
  .details-collapsed summary::-webkit-details-marker {
    display: none;
  }
  /* Sized from the body text, as the Related band's chevron is, not from the
     summary's smaller type. */
  .details-chevron {
    display: inline-block;
    font-size: 0.8125rem;
    width: 0.4em;
    height: 0.4em;
    border-right: 1.5px solid var(--ink-2);
    border-bottom: 1.5px solid var(--ink-2);
    transform: rotate(45deg) translateY(-0.1em);
  }
  .details-collapsed[open] > summary .details-chevron {
    transform: rotate(-135deg);
  }
  .details-collapsed summary:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  @media (width <= 760px) {
    .details-collapsed summary {
      min-height: 44px;
      margin-bottom: 8px;
    }
  }
</style>
