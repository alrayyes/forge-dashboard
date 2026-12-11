<!--
@component
The milestone of an issue, as a dashed chip with a flag, apart from the solid
label chips. The name is cut with an ellipsis; a click, a tap or Enter opens
the milestone's dialog and does not open the issue. The accessible name always
has the whole of it. No whitespace between nodes: the row's cells expect none.
-->
<script lang="ts">
  import { openMilestone } from "#lib/milestone-dialog.js";
  import type { MilestoneDialogTarget } from "#lib/MilestoneDialog.svelte";

  let {
    title,
    id,
    targets,
    onOpenIssue,
    onOpenLinked,
    leave,
  }: {
    title: string;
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
  } = $props();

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

<button
  type="button"
  class="milestone-chip"
  {id}
  aria-label="Milestone: {title}"
  aria-haspopup="dialog"
  onclick={open}
>
  <svg
    viewBox="0 0 16 16"
    class="milestone-flag"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M3.5 14V2.5M3.5 3h8.5l-2 3 2 3H3.5" />
  </svg><span class="milestone-name">{title}</span>
</button>

<style>
  /* Above the title's stretched-link overlay, like the label chips. At least
     24px high, for the target size minimum (WCAG 2.2, 2.5.8). */
  :global(.milestone-chip):where(*) {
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
  :global(.milestone-chip:focus-visible):where(*) {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  :global(.milestone-flag):where(*) {
    width: 11px;
    height: 11px;
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  :global(.milestone-name):where(*) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* In a pop-up's attribute cluster, which is never narrower than its widest
     chip, a share of the cluster is no cap at all: a fixed one cuts the name. */
  :global(.attr-cluster > .milestone-chip) {
    max-width: 200px;
  }
  @media (max-width: 600px) {
    :global(.milestone-chip):where(*) {
      max-width: min(200px, 100%);
    }
  }
</style>
