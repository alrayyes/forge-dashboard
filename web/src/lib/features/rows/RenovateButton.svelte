<!--
@component
The Renovate control of a row: the request for a rebase, or the cancel of one,
which trade places in it, so the focus stays. The board says what it reads and
makes the request. A request that says other words once pressed says them, and
ignores more presses, until the row is drawn again. A locked one says why. The
button stays focusable throughout. The details dialog's footer still builds its
own.
-->
<script lang="ts" module>
  export type RenovateOffer = {
    label: string;
    /** Outlined, in the secondary slot beside the toggle (#6380). */
    secondary?: boolean;
  } & (
    | {
        /** Why it can't be asked for. */
        lock: string;
      }
    | {
        /** A request is out. */
        pending: boolean;
        /** What it says from the press until the next draw. */
        pressedLabel?: string;
        press(button: HTMLButtonElement): void;
      }
  );
</script>

<script lang="ts">
  let {
    offer,
    outlined = false,
  }: { offer: RenovateOffer; outlined?: boolean } = $props();

  const reasonId = $props.id();
  const look = $derived(
    offer.secondary
      ? "row-action row-action-secondary row-action-bot"
      : "row-action",
  );
  // Beside a live Merge it gives up its fill (#6851).
  const openLook = $derived(outlined ? `${look} row-action-outlined` : look);
  // The offer last pressed. Each draw brings a new one.
  let pressed = $state.raw<RenovateOffer | null>(null);

  function press(button: HTMLButtonElement) {
    if ("lock" in offer || offer.pending || pressed === offer) return;
    const asked = offer;
    if (asked.pressedLabel) pressed = asked;
    asked.press(button);
  }
</script>

<!-- The slot is how the board has focus follow a request into the wait chip and
     back (#3279). It is the control's own, not one the board lent it, so a draw
     leaves it. No whitespace between a locked one's parts, as in the board's.
     Prettier would add some. -->
<!-- prettier-ignore -->
{#if "lock" in offer}<span
    class="row-action-locked"
    data-focus-slot="renovate-rebase"
    data-own-focus-slot
    ><button type="button" class={look} aria-describedby={reasonId} aria-disabled="true"
      >{offer.label}</button
    ><span class="row-action-locked-hint" aria-hidden="true">i</span
    ><span class="row-action-reason" id={reasonId} role="tooltip">{offer.lock}</span
    ></span
  >{:else}<button
    type="button"
    class={openLook}
    data-focus-slot="renovate-rebase"
    data-own-focus-slot
    aria-disabled={offer.pending || pressed === offer ? "true" : undefined}
    onclick={(event) => press(event.currentTarget)}
    >{pressed === offer && "pressedLabel" in offer ? offer.pressedLabel : offer.label}</button
  >{/if}
