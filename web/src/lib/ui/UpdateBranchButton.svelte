<!--
@component
The Update branch of a row. The board says whether it can be asked for, and
makes the request. A pressed one says Queued and ignores more presses until the
row is drawn again. A locked one says why: with its own reason, or described by
the words the row already prints, and as a Retry where trying again can help. Its
own reason opens from the info button beside it, never on hover. The button
stays focusable throughout. Beside a Behind chip it is the chip's own fix, a
compact "↻ Update" named Update branch (#7280): the one Update branch there is.
-->
<script lang="ts">
  import type { UpdateBranchOffer } from "#lib/offers.js";
  import LockedReason from "./LockedReason.svelte";

  let {
    offer,
    outlined = false,
    beside = false,
  }: {
    offer: UpdateBranchOffer;
    outlined?: boolean;
    /** Drawn beside the Behind chip, not in the action column. */
    beside?: boolean;
  } = $props();

  const reasonId = $props.id();
  const label = "Update branch";
  // One look wherever it is drawn (#6481).
  const look = $derived(beside ? "row-action behind-update" : "row-action");
  // Its short text keeps the long name for assistive tech.
  const named = $derived(beside ? label : undefined);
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
    class={`${look} row-action-update${outlined ? " row-action-outlined" : ""}`}
    aria-label={pressed === offer ? undefined : named}
    aria-disabled={pressed === offer ? "true" : undefined}
    onclick={(event) => press(event.currentTarget)}
    >{#if pressed === offer}Queued…{:else if beside}<span aria-hidden="true">↻</span> Update{:else}{label}{/if}</button
  >{:else if offer.kind === "described"}<span class="row-action-locked"
    ><button type="button" class={look} aria-label={named} aria-describedby={offer.describedBy} aria-disabled="true"
      >{#if beside}<span aria-hidden="true">↻</span> Update{:else}{label}{/if}</button
    ></span
  >{:else}<span class="row-action-locked"
    ><button
      type="button"
      class={look}
      aria-label={offer.retry ? undefined : named}
      aria-describedby={reasonId}
      aria-disabled={offer.retry ? undefined : "true"}
      onclick={offer.retry}
      >{#if offer.retry}Retry{:else if beside}<span aria-hidden="true">↻</span> Update{:else}{label}{/if}</button
    ><LockedReason id={reasonId} name={label} reason={offer.reason}
    /></span
  >{/if}
