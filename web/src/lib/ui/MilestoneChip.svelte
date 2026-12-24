<!--
@component
The milestone of an issue, as a dashed chip with a flag, apart from the solid
label chips. The name is cut with an ellipsis; a click, a tap or Enter opens
the milestone's dialog and does not open the issue. The accessible name always
has the whole of it. With counts, the chip fills from the left to the share of
the milestone's issues that are closed, drawn the way the CI pill draws its
fill (#7360). No whitespace between nodes: the row's cells expect none.
-->
<script lang="ts">
  import { openMilestone } from "#lib/milestone-dialog.js";
  import { textMarks } from "#lib/search-marks.js";
  import Marked from "./Marked.svelte";
  import type { MilestoneDialogTarget } from "#lib/MilestoneDialog.svelte";
  import {
    type MilestoneCounts,
    milestoneProgress,
  } from "./milestone-counts.js";

  let {
    title,
    id,
    targets,
    onOpenIssue,
    onOpenLinked,
    leave,
    openCount,
    closedCount,
    term = "",
  }: {
    title: string;
    /** What a search looks for, marked in the name. */
    term?: string;
    /** Stable across redraws, so focus can return to this chip. */
    id: string;
    /** The milestone in each repository it is read from. */
    targets: { forge: string; repo: string; number: number }[];
    /** What the dialog asks of the page for an issue or a pull request. */
    onOpenIssue: MilestoneDialogTarget["onOpenIssue"];
    onOpenLinked: MilestoneDialogTarget["onOpenLinked"];
    /**
     * A chip inside a dialog: closes that dialog, then calls `then` with the id
     * to give focus back to when the milestone's dialog closes, so one dialog
     * is open. Absent on the page's own rows.
     */
    leave?: (then: (back: string) => void) => void;
  } & MilestoneCounts = $props();

  const progress = $derived(milestoneProgress({ openCount, closedCount }));
  const filled = $derived(progress.filled);
  const fill = $derived(progress.fill);
  const count = $derived(progress.count);
  const name = $derived(
    progress.started
      ? `Milestone: ${title}, ${progress.closed}`
      : `Milestone: ${title}`,
  );

  function open(event: MouseEvent & { currentTarget: HTMLElement }) {
    const opener = event.currentTarget;
    const show = (openerId: string, from: HTMLElement | null) =>
      openMilestone({
        title,
        targets,
        opener: from,
        openerId,
        onOpenIssue,
        onOpenLinked,
      });
    if (leave) leave((back) => show(back, null));
    else show(id, opener);
  }
</script>

<!-- No whitespace between the nodes: the button's text is the name, once.
     Prettier would add some, and an ignore comment covers one node. -->
<!-- prettier-ignore -->
<span class="milestone-pill"><button
    type="button"
    class={["milestone-chip", filled && "filled"]}
    {id}
    style:--fill={fill}
    aria-label={name}
    aria-haspopup="dialog"
    onclick={open}
  ><svg viewBox="0 0 16 16" class="milestone-flag" aria-hidden="true" focusable="false"><path d="M3.5 14V2.5M3.5 3h8.5l-2 3 2 3H3.5" /></svg><span class="milestone-chip-name"><Marked text={title} ranges={textMarks(title, term)} /></span>{#if filled}<span class="milestone-clip" aria-hidden="true"><span class="milestone-fill"></span></span><span class="milestone-over" aria-hidden="true"><svg viewBox="0 0 16 16" class="milestone-flag" focusable="false"><path d="M3.5 14V2.5M3.5 3h8.5l-2 3 2 3H3.5" /></svg><span class="milestone-chip-name" data-name={title}></span></span>{/if}</button>{#if count}<span class="milestone-count" aria-hidden="true">{count}</span>{/if}</span>

<style>
  /* Plain :global(), with no :where() to scope by: the Issues page's Milestone
     filter draws the same classes on spans, and a scoped rule skips them.
     Above the title's stretched-link overlay, like the label chips. At least
     24px high, for the target size minimum (WCAG 2.2, 2.5.8). */
  :global(.milestone-chip) {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 24px;
    max-width: min(240px, 100%);
    box-sizing: border-box;
    font-family: inherit;
    font-size: 0.65625rem;
    color: var(--ink-2);
    background: none;
    border: 1px dashed var(--ink-3);
    border-radius: 999px;
    padding: 1px 7px;
    flex: none;
    cursor: pointer;
  }
  :global(.milestone-chip:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  :global(.milestone-flag) {
    width: 11px;
    height: 11px;
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  :global(.milestone-chip-name) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* A search's mark sits above the fill's copy of the name (#8468). */
  :global(.milestone-chip-name mark) {
    position: relative;
    z-index: 1;
  }
  /* The name clips what sticks out of it, so a marked one is given room under
     its letters for the underline, without growing the chip. */
  :global(.milestone-chip-name:has(mark)) {
    padding-block: 3px;
    margin-block: -3px;
  }
  /* A name cut before its match shows whole (fit-marked-cuts.ts). */
  :global(.milestone-chip[data-open-cut] .milestone-chip-name) {
    white-space: normal;
    overflow-wrap: anywhere;
    text-align: left;
  }
  /* In a pop-up's attribute cluster, which is never narrower than its widest
     chip, a share of the cluster is no cap at all: a fixed one cuts the name. */
  :global(.attr-cluster > .milestone-pill > .milestone-chip) {
    max-width: 200px;
  }
  /* The fill (#7360), drawn as the CI pill's is: a bar from the left, and the
     same label again over it, clipped to the bar, in the ink for the fill. The
     copy sits on the chip's padding box, so its name breaks where the first
     does and the chip keeps its size. */
  :global(.milestone-clip) {
    position: absolute;
    inset: 0;
    overflow: hidden;
    border-radius: inherit;
  }
  :global(.milestone-fill) {
    position: absolute;
    inset: 0 auto 0 0;
    width: var(--fill, 0%);
    background: var(--good);
  }
  /* The copy's name is drawn by the style, so it is no text to copy, search or
     read: the name is the button's own, once. */
  :global(.milestone-over .milestone-chip-name::after) {
    content: attr(data-name);
  }
  /* The underline of a hovered pill: the copy is out of flow, so it takes none
     from the button and draws its own. */
  :global(.milestone-chip:hover .milestone-over) {
    text-decoration: underline;
  }
  :global(.milestone-over) {
    position: absolute;
    inset: 0;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 7px;
    color: var(--ci-ink-on-fill);
    clip-path: inset(0 calc(100% - var(--fill, 0%)) 0 0);
  }
  /* The pill's outline stays dashed in every state, which marks it as a
     milestone. It turns green once an issue is closed, and the part the fill
     has not reached is sunken. */
  :global(.milestone-chip.filled) {
    border-color: var(--good);
    background: var(--surface-sunken);
  }
  /* The progress beside the pill, like the CI pill's count. */
  :global(.milestone-count) {
    flex: none;
    font-size: 0.6875rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--ink-2);
  }
  :global(.milestone-pill) {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: none;
    min-width: 0;
    max-width: 100%;
  }
  @media (prefers-reduced-motion: no-preference) {
    :global(.milestone-fill) {
      transition: width 0.4s ease;
    }
    :global(.milestone-over) {
      transition: clip-path 0.4s ease;
    }
  }
  @media (max-width: 600px) {
    :global(.milestone-chip) {
      max-width: min(200px, 100%);
    }
  }
</style>
