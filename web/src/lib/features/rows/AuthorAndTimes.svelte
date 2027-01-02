<!--
@component
A row's Activity cell: who it is from on top, one dated line below, in one
narrow cell. The cell goes straight into a row's cells, so no whitespace sits
between it and its neighbours: it would become text there.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { avatarSrc, drawOverInitial } from "#lib/ui/avatar.js";
  import type { Schema } from "#lib/data/api.js";
  import type { FilterableItem } from "#lib/filters.js";
  import { initialOf } from "#lib/label-filter.js";
  import { profileHref } from "#lib/data/profile-link.js";
  import { type Range, sliceMarks } from "#lib/ui/search-marks.js";
  import { formatTime } from "#lib/time.svelte.js";
  import type { TitleHover } from "#lib/ui/title-hover.js";
  import ActivityDate from "#lib/ui/ActivityDate.svelte";
  import Marked from "#lib/ui/Marked.svelte";
  import {
    activityTip,
    activityWord,
    authorParts,
    type Dated,
  } from "#lib/data/activity.js";
  import { ALL_FIELDS, type RowFields } from "./row-fields.js";

  interface Props {
    item: Pick<FilterableItem, "forge" | "author" | "createdAt" | "updatedAt"> &
      Partial<Pick<Schema<"PullRequest">, "authorUrl" | "authorAvatarUrl">> & {
        /** When a closed issue was closed, for a row dated "closed". */
        closedAt?: string | null;
      };
    // How old a time is, in the page's own words.
    ago: (iso: string) => string;
    titleHover: TitleHover;
    /** Which date the line shows: the last activity, or when it was opened
     * (the list's sort). */
    dated?: Dated;
    /** Whether the list leaves the author out (#5857). */
    fields?: Pick<RowFields, "author">;
    /** A page's own date line, drawn in place of the dated one. */
    line?: Snippet;
    /** What a search matched in the author, "[bot]" included. */
    authorMarks?: Range[];
  }

  let {
    item,
    ago,
    titleHover,
    dated = "updated",
    fields = ALL_FIELDS,
    line,
    authorMarks = [],
  }: Props = $props();

  // The avatar and the name are one link to the person's page on the forge,
  // not two links to the same place.
  const profile = $derived(profileHref(item.authorUrl));

  // Derived, so a row drawn again with the same words leaves both alone.
  const authorName = $derived(item.author);
  // A bot's "[bot]" is a small tag after the name, not part of it.
  const parts = $derived(authorParts(item.author ?? ""));
  const dateIso = $derived(
    (dated === "created"
      ? item.createdAt
      : dated === "closed"
        ? (item.closedAt ?? item.updatedAt)
        : item.updatedAt) ?? "",
  );
  const avatarAddress = $derived(`${item.forge} ${item.authorAvatarUrl ?? ""}`);

  function hoverText(name: HTMLElement) {
    if (authorName) titleHover.track(name, authorName);
  }

  // The initial is always drawn and the image sits over it, so a redrawn row
  // is never an empty box (#5124).
  function picture(box: HTMLElement) {
    // A new address takes the old picture away.
    void avatarAddress;
    // Each new draw asks where there is no picture, so a failed one is tried
    // again once its wait is over, and a drawn one is left alone.
    $effect(() => {
      const src = avatarSrc(item.forge, item.authorAvatarUrl);
      if (src && !box.querySelector("img"))
        drawOverInitial(box, src, "author-avatar", 24);
    });
    return () => {
      box.querySelector("img")?.remove();
      box.classList.remove("has-picture");
    };
  }
</script>

<!-- Decorative: the name beside it already says who. The box is 24px whether it
holds the image or the initial, so every name starts at the same x (#3868). The
name is always its own span: the ellipsis and the hover text need an element
that overflows, which the inline-flex link around bare text is not. -->
{#snippet who()}{#if item.author}<span
      class="author-avatar avatar-placeholder"
      aria-hidden="true"
      data-initial={initialOf(item.author)}
      {@attach picture}
    ></span>{/if}<span class="author-name" {@attach hoverText}>
    <Marked
      text={parts.name}
      ranges={sliceMarks(authorMarks, 0, parts.name.length)}
    />
  </span>{#if parts.bot}<span class="bot-tag">
      <Marked
        text="bot"
        ranges={sliceMarks(
          authorMarks,
          parts.name.length + 1,
          parts.name.length + 4,
        )}
      />
    </span>{/if}{/snippet}

<!-- One dated line with its own word and no caption: the list says which date
it sorts by, and the tip gives both exact times. -->
{#snippet when()}<div class="activity-when">
    {#if line}{@render line()}{:else}<ActivityDate
        word={activityWord(dated)}
        iso={dateIso}
        age={ago(dateIso)}
        tip={activityTip(item, formatTime)}
      />{/if}
  </div>{/snippet}

<!-- No aria-label on the link: its name is the visible name, as WCAG 2.5.3
(label in name) and the person's own name ask. -->
{#snippet author()}<div
    class={["author", fields.author && item.author && "has-avatar"]}
  >
    {#if !fields.author}{:else if profile}<a
        class="author-link"
        href={profile}
        target="_blank"
        rel="noopener noreferrer"
      >
        {@render who()}
      </a>{:else}{@render who()}{/if}
  </div>{/snippet}

<div class="activity">{@render author()}{@render when()}</div>

<style>
  /* Each rule is written as :global(...):where(*): scoped to this component,
     with the specificity it had in the global stylesheet, so the row layout
     rules there (.row .author and friends) still hide these cells. */
  :global(.author):where(*) {
    font-size: 0.78125rem;
    color: var(--ink-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  :global(.author.has-avatar):where(*) {
    display: flex;
    align-items: center;
    gap: 6px;
    /* The 24px picture takes 20px of the row's height, as it did at 20px, so
       a row with no link on the author is no taller (#5064). The padding keeps
       the picture inside the box this cell clips to; the margin takes it back. */
    padding-block: 2px;
    margin-block: -2px;
  }
  /* The box, and the image drawOverInitial puts in it, which Svelte does not
     mark as this component's. */
  :global(.author-avatar):where(*),
  :where(span) > :global(.author-avatar) {
    flex: none;
    width: 24px;
    height: 24px;
    margin-block: -2px;
    border-radius: 50%;
    object-fit: cover;
  }
  :global(.author-name):where(*) {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* Above .title::after's stretched overlay (like the CI pill), or the row's
     own click would win and open its dialog; 24px tall, the minimum target
     (WCAG 2.5.8). */
  :global(.author-link):where(*) {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
    min-height: 24px;
    color: inherit;
    text-decoration: none;
  }
  /* A search's mark past the cut opens the name (fit-marked-cuts.ts). */
  :global(.author-name[data-open-cut]) {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  :global(.author-link:hover .author-name):where(*),
  :global(.author-link:hover):where(*) {
    text-decoration: underline;
  }
  /* Drawn inside the link's own box: .author clips overflow, so an outline
     outside the box was cut off (WCAG 2.4.7). */
  :global(.author-link:focus-visible):where(*) {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
    border-radius: 4px;
  }
  :global(.activity):where(*) {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 2px;
    min-width: 0;
  }
  :global(.activity-when):where(*) {
    font-size: 0.75rem;
    color: var(--ink-3);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    min-width: 0;
  }
  /* A small tag, text and not colour, after a bot's name. */
  :global(.bot-tag):where(*) {
    flex: none;
    padding: 0 5px;
    border: 1px solid var(--border);
    border-radius: 4px;
    font-size: 0.625rem;
    line-height: 1.4;
    color: var(--ink-3);
  }
</style>
