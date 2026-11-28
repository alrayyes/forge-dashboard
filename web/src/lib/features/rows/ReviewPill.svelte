<!--
@component
A row's comment pill (#1335): how many comments there are and, where the forge
can say, how many threads are still open. The words are in the accessible name,
the numbers on screen, and the open state is a dot and "open" as well as amber.
It opens the pull request's dialog (#3744); hover or focus shows a tip with the
counts and when the newest comment was written (#4539). Conversation comments
join the count (#1953); the word is "review comment" only while every one of
them is. The caller draws none at zero.
-->
<script lang="ts">
  import { dismissPillTip, hidePillTip, showPillTip } from "#lib/pill-tip.js";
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
  const shown = $derived(
    open > 0 ? `${comments} · ${open} open` : `${comments}`,
  );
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
<span class="pill-tip-host">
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
      width="12"
      height="12"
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
     Neutral while every thread is resolved; amber with a dot and the word
     "open" when some aren't, so it never rests on colour (#1335). */
  :global(.review-pill) {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 0.71875rem;
    font-weight: 500;
    padding: 4px 9px;
    border-radius: 999px;
    white-space: nowrap;
    background: var(--neutral-bg);
    color: var(--ink-3);
    text-decoration: none;
    border: 0;
    font-family: inherit;
    cursor: pointer;
    /* Above .title::after's stretched-link overlay, or the row's own click
       would take it. */
    position: relative;
    z-index: 1;
  }

  :global(.review-pill.open) {
    background: var(--warning-bg);
    color: var(--warning);
  }

  :global(.review-pill .dot) {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex: none;
    background: var(--warning);
  }

  :global(.review-pill:hover) {
    text-decoration: underline;
  }

  /* The comment pill sits at the right of its cell, so its tip opens leftwards
     and stays inside the viewport on a phone (#4539). */
  :global(.status-flags .pill-tip-host > .pill-tip) {
    left: auto;
    right: 0;
  }

  @media (width <= 760px) {
    :global(.review-pill) {
      min-height: 44px;
      box-sizing: border-box;
    }
  }
</style>
