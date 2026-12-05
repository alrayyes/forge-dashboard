<!--
@component
A row's author, Created and Updated cells. They go straight into a row's
cells, so no whitespace sits between elements: it would become text there.
-->
<script lang="ts">
  import { avatarSrc, drawOverInitial } from "#lib/avatar.js";
  import type { Schema } from "#lib/data/api.js";
  import type { FilterableItem } from "#lib/filters.js";
  import { initialOf } from "#lib/label-filter.js";
  import { profileHref } from "#lib/profile-link.js";
  import type { TitleHover } from "#lib/title-hover.js";
  import { ALL_FIELDS, type RowFields } from "./row-fields.js";

  interface Props {
    item: Pick<FilterableItem, "forge" | "author" | "createdAt" | "updatedAt"> &
      Partial<Pick<Schema<"PullRequest">, "authorUrl" | "authorAvatarUrl">>;
    // How old a time is, in the page's own words.
    ago: (iso: string) => string;
    titleHover: TitleHover;
    /** Whether the list leaves the author out (#5857). */
    fields?: Pick<RowFields, "author">;
  }

  let { item, ago, titleHover, fields = ALL_FIELDS }: Props = $props();

  // The avatar and the name are one link to the person's page on the forge,
  // not two links to the same place.
  const profile = $derived(profileHref(item.authorUrl));

  // Derived, so a row drawn again with the same words leaves both alone.
  const authorName = $derived(item.author);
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
        drawOverInitial(box, src, "author-avatar", 20);
    });
    return () => {
      box.querySelector("img")?.remove();
      box.classList.remove("has-picture");
    };
  }
</script>

<!-- Decorative: the name beside it already says who. The box is 20px whether it
holds the image or the initial, so every name starts at the same x (#3868). The
name is always its own span: the ellipsis and the hover text need an element
that overflows, which the inline-flex link around bare text is not. -->
{#snippet who()}{#if item.author}<span
      class="author-avatar avatar-placeholder"
      aria-hidden="true"
      data-initial={initialOf(item.author)}
      {@attach picture}
    ></span>{/if}<span class="author-name" {@attach hoverText}>
    {item.author}
  </span>{/snippet}

<!-- A caption over the value: the row is a two-line card, so a header row would
sit far from the cells it names (#1109). -->
{#snippet time(cell: "created" | "updated", label: string, iso: string)}<div
    class={cell}
  >
    <span class="time-label">{label}</span><span class="time-value">
      {ago(iso)}
    </span>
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

{@render author()}{@render time(
  "created",
  "Created",
  item.createdAt,
)}{@render time("updated", "Updated", item.updatedAt)}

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
  }
  /* The box, and the image drawOverInitial puts in it, which Svelte does not
     mark as this component's. */
  :global(.author-avatar):where(*),
  :where(span) > :global(.author-avatar) {
    flex: none;
    width: 20px;
    height: 20px;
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
  :global(.created):where(*),
  :global(.updated):where(*) {
    display: flex;
    flex-direction: column;
    font-size: 0.75rem;
    color: var(--ink-3);
    font-variant-numeric: tabular-nums;
  }
  :global(.time-label):where(*) {
    font-size: 0.65625rem;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
</style>
