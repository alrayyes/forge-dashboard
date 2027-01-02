<!--
@component
The Update branch of a row. The pop-up's footer draws
the same one. The board says whether it can be asked for, and
makes the request. A pressed one says Queued and ignores more presses until the
row is drawn again. A locked one says why: with its own reason, or described by
the words the row already prints, and as a Retry where trying again can help. Its
own reason opens from the info button beside it, never on hover. The button
stays focusable throughout. It is always outlined: it sits beside the control
that finishes the job, and keeps that look where it stands alone (#8472).
-->
<script lang="ts">
  import type { UpdateBranchOffer } from "#lib/data/offers.js";
  import LockedReason from "./LockedReason.svelte";

  const fallbackId = $props.id();
  let {
    offer,
    reasonId = fallbackId,
  }: {
    offer: UpdateBranchOffer;
    // Given by the pop-up, whose footer is compared as markup from one draw
    // to the next.
    reasonId?: string;
  } = $props();

  const label = "Update branch";
  const look = "row-action row-action-update row-action-outlined";
  // A greyed one keeps the locked look. Its Retry is outlined like the rest.
  const lockedLook = "row-action";
  // The offer last pressed. Each draw brings a new one.
  let pressed = $state.raw<UpdateBranchOffer | null>(null);

  function press(button: HTMLButtonElement) {
    if (offer.kind !== "open" || pressed === offer) return;
    pressed = offer;
    offer.press(button);
  }
</script>

<!-- No whitespace between a locked one's parts, as in the board's. Prettier
     would add some. -->
<!-- prettier-ignore -->
{#if offer.kind === "open"}<button
    type="button"
    class={look}
    aria-disabled={pressed === offer ? "true" : undefined}
    onclick={(event) => press(event.currentTarget)}
    >{pressed === offer ? "Queued…" : label}</button
  >{:else if offer.kind === "described"}<span class="row-action-locked"
    ><button type="button" class={lockedLook} aria-describedby={offer.describedBy} aria-disabled="true"
      >{label}</button
    ></span
  >{:else}<span class="row-action-locked"
    ><button
      type="button"
      class={offer.retry ? `${lockedLook} row-action-outlined` : lockedLook}
      aria-describedby={reasonId}
      aria-disabled={offer.retry ? undefined : "true"}
      onclick={offer.retry}
      >{offer.retry ? "Retry" : label}</button
    ><LockedReason id={reasonId} name={label} reason={offer.reason}
    /></span
  >{/if}
