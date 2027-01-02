<script lang="ts">
  // Close and Reopen on a Milestones row (#9042): a ⋯ menu, or a button of its
  // own on an open milestone with nothing left to do. Closing asks first.
  import { type Snippet, tick } from "svelte";
  import { CONFIRM_GUARD_MS } from "../../data/confirm-guard";
  import {
    closeQuestion,
    doneSentence,
    type MilestoneAction,
    refusedSentence,
    sendMilestoneAction,
  } from "./milestone-actions";
  import type { ListedMilestone } from "./milestones-view";
  import ActionsMenu from "../../ui/ActionsMenu.svelte";

  let {
    m,
    hold,
    forget,
    refusal,
    children,
  }: {
    m: ListedMilestone;
    /** Holds the row's place while its state changes. */
    hold: (m: ListedMilestone) => {
      done: (row: ListedMilestone, sentence: string) => void;
      refused: (sentence: string) => void;
    };
    forget: (m: ListedMilestone) => void;
    /** Why the forge refused the last thing asked of this row. */
    refusal: string;
    /** The progress the control sits under. */
    children: Snippet;
  } = $props();

  let asking = $state(false);
  let busy = $state(false);
  const askId = $props.id();
  let askedAt = 0;
  let side = $state<HTMLElement>();
  let question = $state<HTMLElement>();

  const closed = $derived(m.state === "closed");
  const direct = $derived(!closed && m.openCount === 0);

  async function ask() {
    asking = true;
    forget(m);
    askedAt = Date.now();
    await tick();
    question?.querySelector("button")?.focus({ preventScroll: true });
  }

  // The row's own control, whichever of the two it has by now.
  const focusControl = () =>
    side?.querySelector("button")?.focus({ preventScroll: true });

  async function cancel() {
    if (busy) return;
    asking = false;
    await tick();
    focusControl();
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      void cancel();
    } else if (event.key === "Enter" && event.repeat) {
      // A key held since the question was asked is not an answer to it.
      event.preventDefault();
    }
  }

  function confirm() {
    // The tail of a double-click is not a decision.
    if (Date.now() - askedAt >= CONFIRM_GUARD_MS) void run("close");
  }

  async function run(action: MilestoneAction) {
    if (busy) return;
    busy = true;
    const was = m;
    const held = hold(was);
    try {
      await sendMilestoneAction(was, action);
      const state = action === "close" ? "closed" : "open";
      held.done({ ...was, state }, doneSentence(was, action));
    } catch (error) {
      held.refused(refusedSentence(was, action, (error as Error).message));
    }
    busy = false;
    asking = false;
    await tick();
    // Focus stays on the row, unless the reader has moved on.
    const at = document.activeElement;
    if (at === document.body || side?.closest("li")?.contains(at))
      focusControl();
  }

  const item = $derived({
    id: closed ? "reopen" : "close",
    label: closed ? "Reopen milestone" : "Close milestone",
    pending: busy,
    reason: "",
    run: () => void (closed ? run("reopen") : ask()),
  });
</script>

<div class="mile-side" bind:this={side}>
  {@render children()}
  <div class="mile-act">
    {#if !direct}
      <ActionsMenu label="More actions for {m.title}" groups={[[item]]} />
    {:else if !asking}
      <button
        type="button"
        class="row-action row-action-outlined"
        onclick={ask}
      >
        Close milestone
      </button>
    {/if}
  </div>
</div>
{#if asking}
  <div
    class="mile-ask"
    role="group"
    aria-label="Confirm closing {m.title}"
    bind:this={question}
  >
    <p id={askId}>
      <strong>Close “{m.title}”?</strong>
      {closeQuestion(m.openCount)}
    </p>
    <div class="mile-answers">
      <button
        type="button"
        class="row-action confirm"
        aria-disabled={busy}
        aria-describedby={askId}
        onclick={confirm}
        onkeydown={onKeydown}
      >
        Yes, close milestone
      </button>
      <button
        type="button"
        class="row-action row-action-outlined"
        aria-disabled={busy}
        onclick={cancel}
        onkeydown={onKeydown}
      >
        Not now
      </button>
    </div>
  </div>
{:else if refusal}
  <div class="mile-ask">
    <p class="mile-refused" role="alert">{refusal}</p>
  </div>
{/if}

<style>
  /* The row is the grid these two sit in: see MilestonesPage.svelte. */
  .mile-side {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    grid-column: 2;
    grid-row: 1 / span 2;
  }
  .mile-act {
    display: flex;
    justify-content: flex-end;
  }
  .mile-ask {
    grid-column: 1;
    margin-top: 8px;
    min-width: 0;
    font-size: 0.8125rem;
    overflow-wrap: anywhere;
    cursor: auto;
  }
  .mile-ask p {
    margin: 0;
  }
  .mile-answers {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 8px;
  }
  .mile-refused {
    color: var(--critical);
  }
  @media (width <= 760px) {
    .mile-side {
      grid-column: 1;
      grid-row: auto;
      margin-top: 8px;
    }
    /* The ⋯ button goes to the row's top right, level with the title. */
    .mile-act:has(:global(.actions-menu)) {
      position: absolute;
      top: 4px;
      right: 8px;
    }
  }
</style>
