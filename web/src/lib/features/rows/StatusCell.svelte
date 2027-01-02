<!--
@component
A pull request row's status cell: the CI pill and its counts, the attribute chip cluster, the
button that opens a held run's approval, the merge-state chip (a stopped
auto-merge's Stopped among them), the status block, the wait chip's slot, the action bar (with
Approve last in it, on a row waiting for approval) and
the cue for a locked Close, and the queue button. Merge, Close, the Renovate and
Dependabot controls and Update branch are drawn here, in the bar or the status
block's fix slot;
the wait slot and the rest of those are empty here, as the board still builds
what goes in them. The cluster and
the status block are drawn here, where a list too narrow for the one-line row
keeps them, and place-notes.ts moves them. It is all drawn once, from plain
values.
-->
<script lang="ts">
  import type { ComponentProps } from "svelte";
  import { openLinkCopy, resolveLinkCopy } from "#lib/data/forge-copy.js";
  import type { AttrChipModel } from "#lib/ui/attr-chip-model.js";
  import AttrChips from "#lib/ui/AttrChips.svelte";
  import CiPill from "#lib/ui/CiPill.svelte";
  import CiTally from "#lib/ui/CiTally.svelte";
  import MergeState from "#lib/ui/MergeState.svelte";
  import { type MergeFacts, mergeParts } from "#lib/ui/merge-state.js";
  import StatusBlock from "#lib/ui/StatusBlock.svelte";
  import { mergeIsSolid, solidBeside } from "./one-solid.js";
  import AutoMergeButton from "./AutoMergeButton.svelte";
  import AutoUpdateButton from "./AutoUpdateButton.svelte";
  import CloseButton from "./CloseButton.svelte";
  import MergeButton from "./MergeButton.svelte";
  import type {
    AutoMergeOffer,
    AutoUpdateOffer,
    CloseOffer,
    MergeOffer,
  } from "#lib/data/offers.js";
  import QueueButton, { type QueueOffer } from "./QueueButton.svelte";
  import DependabotButton from "./DependabotButton.svelte";
  import type { DependabotOffer, RenovateOffer } from "#lib/data/offers.js";
  import RenovateButton from "./RenovateButton.svelte";
  import UpdateBranchButton from "#lib/ui/UpdateBranchButton.svelte";
  import type { UpdateBranchOffer } from "#lib/data/offers.js";
  import { parseRunAwaitingApproval } from "#lib/pr-fold.js";

  interface Props {
    item: {
      forge: string;
      url: string;
      repo?: string;
      number?: number;
      runAwaitingApproval?: string | null;
    };
    /** Auto-merge is on, so the cell is laid out around its Cancel. */
    armed: boolean;
    /** The board has at least one action to put in the bar. */
    actions: boolean;
    /** The bar's auto-merge switch, always first in it (#6429). */
    autoMerge: AutoMergeOffer | null;
    /** The bar's Auto-update switch, right of Auto-merge (#5886). */
    autoUpdate?: AutoUpdateOffer | null;
    /** The bar's Renovate control. */
    renovate: RenovateOffer | null;
    /** The bar's Merge, where the server makes it the row's one
     * control or it is locked with none. */
    mergeAction: MergeOffer | null;
    /** The bar's Close, where the server makes it the row's one control. */
    close: CloseOffer | null;
    /** The Renovate control that clears the status block's warning. */
    renovateFix: RenovateOffer | null;
    /** The bar's Dependabot control, in the Renovate control's place. */
    dependabot: DependabotOffer | null;
    /** The Dependabot control that clears the status block's warning. */
    dependabotFix: DependabotOffer | null;
    /** The bar's Update branch: always outlined, left of the main control. */
    update: UpdateBranchOffer | null;
    /** A confirmed conflict: the bar's only control is a link to resolve it
     * on the forge, in the right-hand slot (#5886). */
    resolve?: boolean;
    /** A stopped auto-merge: the bar's solid is a link to the forge, beside
     *  the switch (#5886). */
    open?: boolean;
    /** The attribute tier's chips (#1563); the cluster is drawn without any. */
    chips: AttrChipModel[];
    /** What the pull request is waiting on or blocked by; null for nothing. */
    status:
      | (ComponentProps<typeof StatusBlock> & {
          /** The earlier-answer words, while the forge can't be asked. */
          earlier: string | null;
        })
      | null;
    /** The lasting state of a Close the forge refused. */
    closeLock: { reason?: string | null } | null;
    /** The offer to queue an action for the rate limit reset. */
    queue: QueueOffer | null;
    ci: ComponentProps<typeof CiPill>;
    merge: MergeFacts;
  }

  let {
    item,
    armed,
    actions,
    autoMerge,
    autoUpdate,
    mergeAction,
    close,
    renovate,
    renovateFix,
    dependabot,
    dependabotFix,
    update,
    resolve = false,
    open = false,
    chips,
    status,
    closeLock,
    queue,
    ci,
    merge,
  }: Props = $props();

  const mergeState = $derived(mergeParts(merge));
  // A live Merge is the row's solid button and takes the right-hand slot, so
  // what sits beside it comes first in the bar and in Tab order (#5886).
  const mergeLast = $derived(mergeIsSolid(mergeAction));
  // A bot's rebase on an armed row is outlined, after the toggle (#6380).
  const secondaryBot = $derived(
    dependabot?.kind === "single" && dependabot.secondary ? dependabot : null,
  );
  // A live solid button keeps the fill, and an Open link gives way (#6851).
  const solidOther = $derived(
    solidBeside({
      mergeAction,
      renovate,
      dependabot,
      renovateFix,
      dependabotFix,
    }),
  );
  // An Open link is the row's one solid, so a live Merge or a bot's main
  // rebase keeps the fill and Open is not drawn (#6851).
  const openShown = $derived(open && !solidOther);
  // A bot's rebase gives up its fill beside a live Merge (#6851).
  const botOutlined = $derived(mergeIsSolid(mergeAction));
  const resolveLink = $derived(
    resolve ? { ...resolveLinkCopy(item.forge), href: item.url } : null,
  );
  const openLink = $derived(
    openShown ? { ...openLinkCopy(item.forge), href: item.url } : null,
  );

  // The server says a run is held for someone to approve. The button only
  // opens the pipeline panel, where the runs are approved (#8762).
  const approvable = $derived(
    parseRunAwaitingApproval(item.runAwaitingApproval) === "waiting" &&
      ci.onopen !== undefined,
  );
</script>

{#snippet fixButton()}{#if renovateFix}<RenovateButton
      offer={renovateFix}
      outlined={botOutlined}
    />{:else if dependabotFix}<DependabotButton
      offer={dependabotFix}
      outlined={botOutlined}
    />{/if}{/snippet}

<!-- No whitespace between the nodes: the board reads the cell's text, and an
     empty slot has to match :empty. Prettier would add some. A refused Close locks a button that lives in the
     pop-up, so the row says so in words. -->
<!-- prettier-ignore -->
<div class={armed ? "status-cell status-cell-armed" : "status-cell"}>
  <div class="state-group"><div class="ci-slot"><CiPill {...ci} /><CiTally tally={ci.model.tally} onopen={ci.onopen} /></div><div class="attr-cluster"><AttrChips {chips} /></div></div>{#if mergeState?.pill || mergeState?.where}<div class="status-flags"><MergeState
          merge={mergeState}
        /></div>{:else if mergeState}<MergeState
      merge={mergeState}
    />{/if}{#if status}<div
      class="status-area"
      data-claim={status.earlier ? "carried_over" : undefined}
      title={status.earlier ?? undefined}
    ><StatusBlock
        id={status.id}
        message={status.message}
        next={status.next}
        level={status.level}
        second={status.second}
        stopId={status.stopId}
        fix={status.fix}
        button={renovateFix || dependabotFix ? fixButton : undefined}
      />{#if status.earlier}<span class="sr-only">{` ${status.earlier}`}</span>{/if}</div>{/if}<div class="wait-slot"></div>{#if actions || autoMerge || autoUpdate || mergeAction || close || renovate || dependabot || update || resolveLink || openLink || approvable}<div
      class="row-action-bar"
    >{#if autoMerge}<AutoMergeButton offer={autoMerge} />{/if}{#if autoUpdate}<AutoUpdateButton offer={autoUpdate} />{/if}{#if renovate?.secondary}<RenovateButton offer={renovate} />{/if}{#if secondaryBot}<DependabotButton offer={secondaryBot} />{/if}{#if mergeAction && !mergeLast}<MergeButton offer={mergeAction} />{/if}{#if update}<UpdateBranchButton offer={update} />{/if}{#if close}<CloseButton offer={close} />{/if}{#if renovate && !renovate.secondary}<RenovateButton offer={renovate} outlined={botOutlined} />{/if}{#if dependabot && !secondaryBot}<DependabotButton offer={dependabot} outlined={botOutlined} />{/if}{#if mergeAction && mergeLast}<MergeButton offer={mergeAction} />{/if}{#if resolveLink}<a
          class="row-action row-action-resolve"
          href={resolveLink.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={resolveLink.ariaLabel}
        >{resolveLink.text}<span aria-hidden="true">{" ↗"}</span></a>{/if}{#if openLink}<a
          class="row-action row-action-resolve"
          href={openLink.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={openLink.ariaLabel}
        >{openLink.text}<span aria-hidden="true">{" ↗"}</span></a>{/if}{#if approvable}<button
        type="button"
        class="row-action row-action-approve"
        aria-haspopup="dialog"
        aria-label={`Approve held runs of ${item.repo}#${item.number}`}
        onclick={(event) => ci.onopen?.(event.currentTarget)}>Approve</button
      >{/if}</div>{/if}{#if autoUpdate?.reason}<p class="auto-update-reason">{autoUpdate.reason}</p>{/if}{#if closeLock}<span
      class="row-lock-cue row-action-note"
    >
      <span class="row-action-note-reason">Close locked</span
      >{#if closeLock.reason}<span class="row-action-note-next">
          {closeLock.reason}
        </span>{/if}
    </span>{/if}{#if queue}<QueueButton offer={queue} />{/if}
</div>

<style>
  /* The look of the cell and of its own parts. Where the cell sits in a row,
     and what the board puts into the slots, stay in the global stylesheet,
     whose layout rules are more specific than these. */

  /* The CI slot (#1563): a running state and the outcome it leads to share one
     box of one size, so a run turns into its result without the row moving. */
  :global(.state-group):where(*) {
    flex: 1 1 100%;
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  /* The merge-state chip's slot, after the CI pill. */
  :global(.status-flags):where(*) {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    min-width: 0;
  }
  :global(.status-cell):where(*) {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  /* A line of its own under the switches, ending where they do (#9152). It
     goes as soon as the switch is pressed off, before the write has landed. */
  .auto-update-reason {
    flex: 1 0 100%;
    min-width: 0;
    margin: 0;
    text-align: end;
    font-size: 0.75rem;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  .row-action-bar:has(> :global(.row-action-auto-update[aria-checked="false"]))
    + .auto-update-reason {
    display: none;
  }
  /* Past a card's width the switches' 44px targets reach into the space
     below them, so the line starts that much lower. */
  @media (width > 760px) {
    .auto-update-reason {
      margin-top: 9px;
    }
  }
  /* The reason comes from the forge; a long unbroken one wraps in the cue
     instead of pushing the row wider. */
  :global(.row-lock-cue):where(*) {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  /* The row's one control. Beside the status on a wide screen the bar has no
     box of its own; on a phone it is the card's last tier. */
  :global(.row-action-bar):where(*) {
    display: contents;
  }
  /* The waiting chip (#1229): one chip in a slot that takes room only while a
     chip is in it (#4590). */
  :global(.wait-slot):where(*) {
    flex: 1 0 100%;
    min-width: 0;
    display: flex;
    align-items: stretch;
    height: 44px;
    /* Above the row's stretched link, like every other control in the cell. */
    position: relative;
    z-index: 1;
  }
  /* #4596: on a desktop the slot takes no room while it is empty. The phone
     card, 760px and narrower, keeps the full-width 59px slot below (#4590). */
  @media (width > 760px) {
    :global(.wait-slot):where(*) {
      flex: 0 1 auto;
      max-width: 100%;
      height: auto;
    }
    :global(.wait-slot:empty):where(*) {
      display: none;
    }
  }
  @media (width <= 760px) {
    /* The chip sits in the card at its full width. */
    :global(.status-cell):where(*) {
      flex: 1 1 100%;
      min-width: 0;
    }
    /* An empty slot is not drawn and reserves nothing (#4590): a card with no
       chip is no taller than its content. A chip takes its 59px when the
       user's own tap makes it appear, so the card grows once, downwards. The
       slot follows the pill and the lines under it in the markup, so a chip
       reads as space below the status (#3264) and Tab never jumps back up. */
    :global(.wait-slot):where(*) {
      height: 59px;
    }
    :global(.status-cell > .wait-slot:empty):where(*) {
      display: none;
    }
    :global(.status-cell):where(*) {
      justify-content: flex-start;
    }
    :global(.state-group):where(*) {
      flex: 0 0 auto;
      /* It never shrinks, so without this a long CI pill sizes it past the
         card and the pill's own max-width resolves against that (#5118). */
      max-width: 100%;
      justify-content: flex-start;
    }
    /* The card's last tier: the one control after a hairline divider, the full
       width and 44px tall (WCAG 2.5.5). */
    :global(.row-action-bar):where(*) {
      display: flex;
      flex: 1 1 100%;
      flex-flow: row wrap;
      align-items: stretch;
      gap: 8px;
      margin-top: 4px;
      padding-top: 10px;
      border-top: 1px solid var(--border);
    }
  }
  /* The card's author and status share a line when the window is wide enough,
     so the status is not a line further down. */
  @media (max-height: 440px) and (orientation: landscape) {
    :global(.status-cell):where(*) {
      flex: 1 1 260px;
    }
  }
</style>
