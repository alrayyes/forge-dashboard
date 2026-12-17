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
      <summary>Generated description</summary>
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
  .details-collapsed summary {
    cursor: pointer;
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--ink-2);
    /* 24px tall (2.5.8). The margin gives back what the height took. */
    min-height: 24px;
    margin-bottom: 2px;
  }
  .details-collapsed summary:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  @media (width <= 760px) {
    .details-collapsed summary {
      min-height: 44px;
      margin-bottom: 8px;
      display: flex;
      align-items: center;
    }
  }
</style>
