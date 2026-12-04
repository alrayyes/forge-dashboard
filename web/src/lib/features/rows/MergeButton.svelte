<!--
@component
The Merge of a row, where the server marks it the row's primary action or, with
no other, while it is locked. The board says what it is: a button, a locked one
and why, the confirm step with its Cancel and countdown, or the request on its
way. The press that arms the confirm step hands its focus to it. A pressed
Confirm says Merging and ignores more presses until the row is drawn again. The
button stays focusable throughout. The details dialog's footer draws it too, in
a node of its own, from the same offer.
-->
<script lang="ts" module>
  export type MergeOffer =
    | {
        kind: "open";
        /** The id the focus finds it by, when the confirm step is cancelled. */
        id: string;
        press(): void;
      }
    | {
        kind: "confirm";
        /** The confirm button's id. */
        id: string;
        number: number;
        armKey: string;
        /** The step's whole time, and how much of it is already gone. */
        timeoutMs: number;
        elapsedMs: number;
        /** Whether the press was a decision: not the second click of a double
         * click, nor a repeated key. */
        confirm(event: MouseEvent): boolean;
        cancel(event: MouseEvent): void;
      }
    /** The request is out. */
    | { kind: "merging"; id: string }
    | {
        kind: "locked";
        /** Why it can't be asked for. */
        reason: string;
        /** Where trying again can help. */
        retry?: () => void;
        /** What happens next: printed, with the reason, beside the button.
         * Empty prints the reason alone; none puts it in a tip. */
        note?: string;
        /** An element that already says why, which then needs no words here. */
        describedBy?: string;
      }
    /** A wait the row says in words, with no button. */
    | { kind: "wait"; words: string };
</script>

<script lang="ts">
  let { offer }: { offer: MergeOffer } = $props();

  const reasonId = $props.id();
  // The offer last confirmed. Each draw brings a new one.
  let confirmed = $state.raw<MergeOffer | null>(null);

  // The press that arms the confirm step takes the focus with it: the button it
  // was on is gone once the step is drawn. Plain, so that binding them does not
  // run the effect again.
  // Only the effect reads it, which must not run again when the button is bound.
  // svelte-ignore non_reactive_update
  let confirmButton: HTMLButtonElement | undefined;
  let pressed = false;
  $effect(() => {
    if (offer.kind === "confirm" && pressed) confirmButton?.focus();
    pressed = false;
  });

  function confirm(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
    if (offer.kind !== "confirm" || confirmed === offer) return;
    if (offer.confirm(event)) confirmed = offer;
  }
</script>

<!-- No whitespace between a part and the next, as in the board's. Prettier
     would add some. -->
<!-- prettier-ignore -->
{#if offer.kind === "open"}<span class="row-action-group"
    ><button
      type="button"
      class="row-action"
      id={offer.id}
      onclick={() => {
        pressed = true;
        offer.press();
      }}
      >Merge</button
    ></span
  >{:else if offer.kind === "confirm"}<span
    class="row-action-group confirm-group"
    role="group"
    aria-label={`Confirm merge of #${offer.number}`}
    data-arm-key={offer.armKey}
    ><button
      class="row-action confirm"
      id={offer.id}
      aria-disabled={confirmed === offer ? "true" : undefined}
      bind:this={confirmButton}
      onclick={confirm}
      >{confirmed === offer ? "Merging…" : "Confirm merge?"}</button
    ><button
      type="button"
      class="row-action cancel"
      onclick={(event) => offer.cancel(event)}
      >Cancel</button
    ><span class="confirm-hint">Esc or click away to cancel</span
    ><span
      class="confirm-countdown"
      aria-hidden="true"
      style:animation-duration={`${offer.timeoutMs}ms`}
      style:animation-delay={`-${offer.elapsedMs}ms`}
    ></span
    ></span
  >{:else if offer.kind === "merging"}<span class="row-action-group"
    ><button class="row-action confirm" id={offer.id} aria-disabled="true"
      >Merging…</button
    ></span
  >{:else if offer.kind === "wait"}<span class="merge-wait">{offer.words}</span
  >{:else if offer.describedBy}<span class="row-action-locked"
    ><button
      type="button"
      class="row-action"
      aria-describedby={offer.describedBy}
      aria-disabled={offer.retry ? undefined : "true"}
      onclick={offer.retry}
      >{offer.retry ? "Retry" : "Merge"}</button
    ></span
  >{:else if offer.note !== undefined}<span
    class="row-action-locked row-action-locked-visible"
    ><button
      type="button"
      class="row-action"
      aria-describedby={reasonId}
      aria-disabled={offer.retry ? undefined : "true"}
      onclick={offer.retry}
      >{offer.retry ? "Retry" : "Merge"}</button
    ><span class="row-action-note" id={reasonId}
      ><span class="row-action-note-reason">{offer.reason}</span
      >{#if offer.note}<span class="row-action-note-next">{offer.note}</span
        >{/if}</span
    ></span
  >{:else}<span class="row-action-locked"
    ><button
      type="button"
      class="row-action"
      aria-describedby={reasonId}
      aria-disabled={offer.retry ? undefined : "true"}
      onclick={offer.retry}
      >{offer.retry ? "Retry" : "Merge"}</button
    ><span class="row-action-locked-hint" aria-hidden="true">i</span
    ><span class="row-action-reason" id={reasonId} role="tooltip">{offer.reason}</span
    ></span
  >{/if}
