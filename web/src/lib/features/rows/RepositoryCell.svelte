<!--
@component
A row's Repository cell: the forge's mark (its badge when the forge has no
drawing), the repository's logo and its name. It
goes straight into a row's grid, so no whitespace sits between elements: it
would become text there.
-->
<script lang="ts">
  import { avatarSrc, noteImageFailed } from "#lib/avatar.js";
  import type { FilterableItem } from "#lib/filters.js";
  import type { TitleHover } from "#lib/title-hover.js";
  import { dragGuard } from "#lib/ui/drag-guard.js";
  import ForgeBadge from "#lib/ui/ForgeBadge.svelte";
  import ForgeMark from "#lib/ForgeMark.svelte";
  import { forgeLabelOf } from "#lib/forges.js";
  import { ALL_FIELDS, type RowFields } from "./row-fields.js";

  interface Props {
    item: Pick<FilterableItem, "forge" | "repo">;
    logoUrl: string | undefined;
    titleHover: TitleHover;
    /** Which of the cell's parts the list leaves out (#5857). */
    fields?: Pick<RowFields, "forge" | "repo" | "logo">;
    /** A stacked row's step, drawn in the name's place (#5879). The stack's
     * header names the repository, so the name is left to screen readers. */
    step?: { n: number; of: number };
  }

  let {
    item,
    logoUrl,
    titleHover,
    fields = ALL_FIELDS,
    step,
  }: Props = $props();

  // The repository's own logo, only when the forge has one; a repository
  // without one draws nothing, so the row doesn't shift.
  const src = $derived(avatarSrc(item.forge, logoUrl));
  // Until the row is drawn again, which hands in a new item.
  let failed = $derived.by(() => {
    void item;
    return false;
  });
  const repo = $derived(item.repo);

  // A failed load drops the image and leaves the name alone, and a redraw
  // shortly after doesn't ask again (#5124).
  function dropLogo() {
    if (src) noteImageFailed(src);
    failed = true;
  }

  function hoverText(repoName: HTMLElement) {
    // .repo-name truncates via CSS text-overflow: ellipsis — a title is what
    // lets a mouse user actually read the full name on hover. It is set only
    // while the name is cut, as for a pull request title (#1961); the
    // truncation is purely visual, so a screen reader already reads the
    // untruncated text content regardless.
    titleHover.track(repoName, repo);
  }

  // Added as plain listeners: Svelte's own would run later, from the row. It
  // reads nothing that changes, so they go on once.
  function passClick(repoName: HTMLElement) {
    // The name sits above the row's stretched link so the pointer reaches it
    // and the hover text shows; a click on it still does what a click anywhere
    // else on the row does. A drag over the name is a text selection, as on the
    // title, and the click is passed on whole, so its modifier keys and button
    // survive.
    const wasDrag = dragGuard(repoName);
    repoName.addEventListener("click", (event) => {
      if (wasDrag(event)) return;
      const title = repoName.closest(".row")?.querySelector(".title");
      title?.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          detail: event.detail,
          clientX: event.clientX,
          clientY: event.clientY,
          button: event.button,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          shiftKey: event.shiftKey,
          altKey: event.altKey,
        }),
      );
    });
  }
</script>

<!-- The logo is decorative: the name beside it already says which repository. -->
<div class="repo">
  {#if fields.forge}<span class="forge-mark-cell">
      <ForgeMark forge={item.forge} size={18} alone>
        {#snippet children()}<span aria-hidden="true">
            <ForgeBadge forge={item.forge} />
          </span>{/snippet}
      </ForgeMark><span class="sr-only">{forgeLabelOf(item.forge)}</span>
    </span>{/if}{#if step}<span class="stack-step">
      <span aria-hidden="true">{step.n}</span><span class="sr-only">
        Step {step.n} of {step.of}
      </span>
    </span>{/if}{#if !step && fields.logo && src && !failed}<img
      class="repo-logo"
      {src}
      alt=""
      width="16"
      height="16"
      loading="lazy"
      referrerpolicy="no-referrer"
      onerror={dropLogo}
    />{/if}{#if fields.repo}<span
      class={["repo-name", step && "sr-only"]}
      {@attach step ? undefined : hoverText}
      {@attach step ? undefined : passClick}
    >
      {item.repo}
    </span>{/if}
</div>

<style>
  /* :global(...):where(*), as in AuthorAndTimes.svelte: the row layout rules in
     the global stylesheet (.row .repo and friends) still place this cell. */
  :global(.repo):where(*) {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  /* A cut name (the one carrying hover text) sits above the stretched overlay
     (.title::after), so the pointer reaches the text and the browser can show
     it. A click on it is passed on to the row's title. A name that fits has
     nothing to show, so it stays under the overlay and leaves the row's whole
     hit area to the title. */
  :global(.forge-mark-cell):where(*) {
    display: inline-flex;
    align-items: center;
    flex: none;
    color: var(--ink);
  }
  :global(.repo-name[title]):where(*) {
    position: relative;
    z-index: 1;
  }
  :global(.repo-name):where(*) {
    font-family: "IBM Plex Mono", monospace;
    font-size: 0.78125rem;
    color: var(--ink-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
