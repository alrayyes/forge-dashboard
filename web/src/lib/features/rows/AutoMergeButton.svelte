<!--
@component
The auto-merge toggle of a row. Its label never changes: pressed says whether
auto-merge is on, with a check and a tint, so colour does not carry it alone
(the APG button pattern). The board says what it reads and makes the request. A
pressed one is busy, and ignores more presses, until the row is drawn again. The
button stays focusable throughout. The details dialog's footer still builds its
own Enable and Cancel.
-->
<script lang="ts" module>
  export type AutoMergeOffer = {
    /** Auto-merge is on. */
    on: boolean;
    /** The request is out. */
    busy: boolean;
    /** Where the forge holds the merge, what turning it off does to it. */
    title?: string;
    press(button: HTMLButtonElement): void;
  };
</script>

<script lang="ts">
  let { offer }: { offer: AutoMergeOffer } = $props();

  // The offer last pressed. Each draw brings a new one.
  let pressed = $state.raw<AutoMergeOffer | null>(null);
  const busy = $derived(offer.busy || pressed === offer);

  function press(button: HTMLButtonElement) {
    if (busy) return;
    pressed = offer;
    offer.press(button);
  }
</script>

<!-- The slot is how the board has focus follow a request into the wait chip and
     back (#3279). It is the control's own, not one the board lent it, so a draw
     leaves it. The mark's slot is there in every state, so the toggle is as wide
     off, on or busy, and the class that lays a waiting row out around the button
     stays. The mark is a check when on and a spinner while a request is out,
     both hidden from the name, and a polite line from the board (the feedback
     line) tells a screen reader what is pending. No whitespace in the label,
     which is the button's name. Prettier would add some. -->
<!-- prettier-ignore -->
<button
  type="button"
  class="row-action row-action-secondary row-action-toggle row-action-enable"
  data-focus-slot="cancel-auto-merge"
  data-own-focus-slot
  aria-pressed={offer.on}
  aria-disabled={busy ? "true" : undefined}
  data-busy={busy ? "true" : undefined}
  title={offer.title}
  onclick={(event) => press(event.currentTarget)}
  ><span class="row-action-mark" aria-hidden="true"
    >{#if busy}<span class="row-action-spinner"></span>{:else if offer.on}✓{/if}</span
  >Auto-merge</button
>
