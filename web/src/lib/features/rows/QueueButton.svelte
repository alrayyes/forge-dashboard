<!--
@component
The offer to queue a row's action for the rate limit reset (#756). The board
says what it reads and makes the request. A click is ignored while the request
is out, and after one that was accepted until the row is drawn again, which
says what is offered then. The button stays focusable throughout (#3289). The
details dialog's footer draws it too, from the same offer.
-->
<script lang="ts" module>
  export interface QueueOffer {
    label: string;
    /** Asks for it; resolves to whether it was accepted. */
    send(): Promise<boolean>;
  }
</script>

<script lang="ts">
  let { offer }: { offer: QueueOffer } = $props();

  let sending = $state(false);
  // The offer last accepted. Each draw brings a new one.
  let accepted = $state.raw<QueueOffer | null>(null);
  const pending = $derived(sending || accepted === offer);

  async function queue() {
    if (pending) return;
    const asked = offer;
    sending = true;
    if (await asked.send()) accepted = asked;
    sending = false;
  }
</script>

<!-- The queue button gives way to the wait chip's Cancel; the slot is how the
     board has focus follow the swap (#3312). It is the button's own, not one
     the board lent it, so a draw leaves it. -->
<button
  type="button"
  class="row-action"
  data-focus-slot="queued-action"
  data-own-focus-slot
  aria-disabled={pending ? "true" : undefined}
  onclick={queue}
>
  {offer.label}
</button>
