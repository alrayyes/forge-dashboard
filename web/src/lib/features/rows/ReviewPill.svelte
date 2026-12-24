<!--
@component
A row's comment pill (#1335): the threads still open, where the forge can say,
else the comment total, quiet. The words are in the accessible name and the tip,
the number on screen, and the open state is a dot and "open", never colour alone.
It opens the pull request's dialog (#3744); hover or focus shows a tip with the
counts and when the newest comment was written (#4539). Conversation comments
join the count (#1953); the word is "review comment" only while every one of
them is. The caller draws none at zero. A row draws it in its title cell, among
the chips (#8473).
-->
<script lang="ts">
  import {
    dismissPillTip,
    hidePillTip,
    showPillTip,
    touchPillTip,
  } from "#lib/pill-tip.js";
  import {
    commentCount,
    commentPillTip,
    type CommentFacts,
  } from "./review-pill-tip.js";

  interface Props {
    item: CommentFacts;
    /** Stable, so a dialog can hand focus back after a redraw. */
    triggerId: string;
    onOpen: (triggerId: string) => void;
  }

  let { item, triggerId, onOpen }: Props = $props();

  const uid = $props.id();
  const tipId = `pill-tip-${uid}`;
  const comments = $derived(commentCount(item));
  const word = $derived(
    (item.conversationComments ?? 0) > 0 ? "comment" : "review comment",
  );
  const open = $derived(item.unresolvedThreads ?? 0);
  const plural = (n: number, word: string) =>
    `${n} ${word}${n === 1 ? "" : "s"}`;
  // The open count alone: the total is in the name and the dialog (#5892).
  const shown = $derived(open > 0 ? `${open} open` : `${comments}`);
  const spoken = $derived(
    open > 0
      ? `${plural(comments, word)}, ${plural(open, "unresolved thread")}`
      : plural(comments, word),
  );
  // Read once, as the row is drawn: the age in it moves on the next redraw.
  const tip = $derived(
    commentPillTip({
      comments,
      open,
      word,
      lastCommentAt: item.lastCommentAt,
    }),
  );

  type TipEvent<E> = E & { currentTarget: Element };
  const show = (e: TipEvent<FocusEvent>) =>
    showPillTip(e.currentTarget, e.currentTarget.parentElement!);
  const hide = (e: TipEvent<FocusEvent>) =>
    hidePillTip(e.currentTarget.parentElement!);
  const dismiss = (e: TipEvent<KeyboardEvent>) =>
    dismissPillTip(e.currentTarget.parentElement!, e);
</script>

<!-- The tip's listeners sit on the pill itself, so they answer a focus made
     in the turn the row is drawn. No whitespace between the nodes. -->
<span class="pill-tip-host" {@attach touchPillTip}>
  <button
    type="button"
    class={open > 0 ? "review-pill open" : "review-pill"}
    id={triggerId}
    title={tip}
    aria-describedby={tipId}
    onclick={() => onOpen(triggerId)}
    onfocus={show}
    onblur={hide}
    onkeydown={dismiss}
  >
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>{#if open > 0}<span class="dot"></span>{/if}<span
      class="review-pill-text"
      aria-hidden="true"
    >
      {shown}
    </span><span class="sr-only">{spoken}</span>
  </button><span class="pill-tip" id={tipId} role="tooltip">
    {tip}
  </span>
</span>

<style>
  /* Plain :global(), with no :where() to scope by: the pill's class says
     exactly what it is, and these keep the specificity they had in
     /style.css. The one-line row's own rules for the pill stay there. */

  /* A button, not a plain badge, since it opens the pull request's dialog.
     Quiet (the icon and the total in --ink-2, no fill or border) while no thread is
     known to be open; outlined, with an amber dot and "N open", when some are,
     so the state is never colour alone (#1335). Text, icon and dot are the size of
     the filter pills' (#8254). 28px drawn, 24px among a title's chips, with a
     transparent border so the outline moves nothing (#5892). */
  :global(.review-pill) {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    box-sizing: border-box;
    min-height: 28px;
    font-size: 0.8125rem;
    font-weight: 500;
    /* 8px and the 1px border make the 9px it always took. */
    padding: 0 8px;
    border: 1px solid transparent;
    border-radius: 999px;
    white-space: nowrap;
    background: transparent;
    color: var(--ink-2);
    text-decoration: none;
    font-family: inherit;
    cursor: pointer;
    /* Above .title::after's stretched-link overlay, or the row's own click
       would take it. */
    position: relative;
    z-index: 1;
  }

  :global(.review-pill.open) {
    border-color: var(--control-border);
    color: var(--ink);
  }

  :global(.review-pill .dot) {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex: none;
    background: var(--warning);
  }

  :global(.review-pill:hover) {
    text-decoration: underline;
  }

  /* In a row it is one of the title's chips, so it takes their height and text
     size (#8473). */
  :global(.title-cell .review-pill) {
    min-height: 24px;
    font-size: 0.75rem;
  }

  @media (width <= 760px) {
    /* Drawn no taller; the target is 44px, as .filter-pill does (#1753). The
       margin keeps the 44px line the card's other pills sit on, and the ::after
       fills it. It stops at the padding box sideways, or the pill would scroll. */
    :global(.review-pill) {
      margin-block: 8px;
    }
    :global(.review-pill::after) {
      content: "";
      position: absolute;
      /* From the padding box, inside the 1px border: 9px reaches 8px past the
         drawn edge, 44px in all. */
      inset: -9px 0;
    }
    /* The same reach from a 24px chip, with no margin: the line under the
       title stays a line of chips, and the reach runs into the gaps around it
       (#8473). */
    :global(.title-cell .review-pill) {
      margin-block: 0;
    }
    :global(.title-cell .review-pill::after) {
      inset: -11px 0;
    }
  }
</style>
